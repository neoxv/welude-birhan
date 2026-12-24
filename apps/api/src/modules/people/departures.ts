import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { daysAfter, type IsoDate } from '@wbssms/shared/calendar';
import type { Departure, NewDeparture, Return } from '@wbssms/shared/departures';
import { desc, eq, inArray } from 'drizzle-orm';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import type { PersonOnDay } from './people.ts';
import { departure, person as personTable } from './tables.ts';

type Row = typeof departure.$inferSelect;

/**
 * That Learners have left the school or died, and that they came back. The caller has locked the
 * person, decides who may do it, and logs it in the words of all decisions, as with `SectionMoves`.
 */
@Injectable()
export class Departures {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /** Everything that was recorded, the latest first. The caller decides who may read it. */
  async history(personId: string): Promise<Departure[]> {
    return (await this.#of(personId)).map(
      ({ id, kind, startsOn, reason, endsOn, returnReason, mistakeReason }) => ({
        ...{ id, kind, startsOn, reason },
        return: endsOn ? { startsOn: daysAfter(endsOn, 1), reason: returnReason! } : null,
        mistake: mistakeReason ? { reason: mistakeReason } : null,
      }),
    );
  }

  /** Records that a Learner has left or died, or that one who had left has died since. */
  async record(person: PersonOnDay, said: NewDeparture, userId: string): Promise<void> {
    const { kind, startsOn } = said;
    this.#requirePast(startsOn);
    const [found] = await this.database.connection
      .select({ learnerFrom: personTable.learnerFrom })
      .from(personTable)
      .where(eq(personTable.id, person.id));
    if (person.memberNumber || !found?.learnerFrom) throw notALearner();
    const counting = (await this.#of(person.id)).filter(({ mistakeReason }) => !mistakeReason);
    const open = counting.filter(({ endsOn }) => !endsOn);
    if (open.length > 0 && (kind === 'left' || open.some((one) => one.kind === 'died'))) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'people.has_left_already',
        'It is on record already that this Learner has left or died',
      );
    }
    if (startsOn < found.learnerFrom) {
      throw wrongDay('people.before_registration', 'must not be before the registration');
    }
    // What is still open began before a death, too.
    if (counting.some((one) => startsOn < (one.endsOn ? daysAfter(one.endsOn, 1) : one.startsOn))) {
      throw wrongDay('people.before_return', 'must not be before what was recorded last');
    }
    await this.database.connection.insert(departure).values({
      ...{ id: randomUUID(), personId: person.id, ...said },
      ...{ recordedAt: this.clock.now(), recordedBy: userId },
    });
  }

  /** Records that someone who had left is here again. */
  async comeBack(personId: string, { startsOn, reason }: Return, userId: string): Promise<void> {
    const open = await this.#open(personId);
    if (open.some(({ kind }) => kind === 'died')) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'people.has_died',
        'It is on record that this person has died',
      );
    }
    this.#requirePast(startsOn);
    if (open.some((one) => startsOn <= one.startsOn)) {
      throw wrongDay('people.not_after_leaving', 'must be after the day on which they left');
    }
    await this.database.connection
      .update(departure)
      .set({ endsOn: daysAfter(startsOn, -1), returnReason: reason, returnedBy: userId })
      .where(
        inArray(
          departure.id,
          open.map(({ id }) => id),
        ),
      );
  }

  /** Records that the last departure was a mistake, so that it counts on no day. */
  async takeBack(personId: string, reason: string, userId: string): Promise<void> {
    const [last] = await this.#open(personId);
    await this.database.connection
      .update(departure)
      .set({ mistakeReason: reason, mistakenBy: userId })
      .where(eq(departure.id, last!.id));
  }

  /** Those from which nobody has come back, the latest first, of whom there must be one. */
  async #open(personId: string): Promise<Row[]> {
    const open = (await this.#of(personId)).filter((one) => !one.endsOn && !one.mistakeReason);
    if (open.length > 0) return open;
    throw new ApiError(
      HttpStatus.CONFLICT,
      'people.has_not_left',
      'It is not on record that this Learner has left or died',
    );
  }

  #of(personId: string): Promise<Row[]> {
    return this.database.connection
      .select()
      .from(departure)
      .where(eq(departure.personId, personId))
      .orderBy(desc(departure.startsOn), desc(departure.recordedAt));
  }

  #requirePast(day: IsoDate): void {
    if (day > this.clock.today()) {
      throw wrongDay('people.day_in_future', 'must not be after today');
    }
  }
}

const notALearner = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'people.not_a_learner',
    'Only a Learner leaves in this way. A Member leaves by a decision about the Status',
  );

const wrongDay = (code: `people.${string}`, message: string) =>
  new ApiError(HttpStatus.BAD_REQUEST, code, 'This cannot have been on that day', [
    { path: 'startsOn', message },
  ]);
