import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { type IsoDate, toEthiopian } from '@wbssms/shared/calendar';
import { writeMemberNumber } from '@wbssms/shared/settings';
import { sql } from 'drizzle-orm';
import { ApiError } from '../../platform/api-error.ts';
import { Database } from '../../platform/database/database.ts';
import { MemberNumbering } from '../settings/index.ts';
import { numberSequence } from './tables.ts';

@Injectable()
export class MemberNumbers {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberNumbering) private readonly numbering: MemberNumbering,
  ) {}

  /**
   * Issues the next number for this Section letter and the Ethiopian year of joining. It locks the
   * row of that letter and year, so everyone else who needs one waits until the transaction ends:
   * call it as late in the transaction as possible.
   */
  async issue(letter: string, joinedOn: IsoDate): Promise<string> {
    const [memberNumber] = await this.issueAll([{ letter, joinedOn }]);
    return memberNumber!;
  }

  /**
   * The same for many people, in their order. It goes by letter and year, so that two transactions
   * that issue many never wait for each other.
   */
  async issueAll(wanted: readonly { letter: string; joinedOn: IsoDate }[]): Promise<string[]> {
    const groups = new Map<string, { letter: string; year: number; places: number[] }>();
    for (const [place, { letter, joinedOn }] of wanted.entries()) {
      const year = toEthiopian(joinedOn).year % 100;
      const key = `${letter} ${String(year).padStart(2, '0')}`;
      const group = groups.get(key) ?? { letter, year, places: [] };
      group.places.push(place);
      groups.set(key, group);
    }
    const format = await this.numbering.format();
    const issued: string[] = [];
    for (const key of [...groups.keys()].sort()) {
      const { letter, year, places } = groups.get(key)!;
      const last = await this.#take(letter, year, places.length);
      if (last >= 10 ** format.sequenceDigits) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'membership.numbers_used_up',
          `Every number for ${letter} and the year ${year} has been issued. More digits make more`,
        );
      }
      for (const [index, place] of places.entries()) {
        const sequence = last - places.length + 1 + index;
        issued[place] = writeMemberNumber({ letter, year, sequence }, format);
      }
    }
    return issued;
  }

  /** Counts on by this many, and gives the last of them. */
  async #take(letter: string, year: number, count: number): Promise<number> {
    const [counted] = await this.database.connection
      .insert(numberSequence)
      .values({ letter, year, lastIssued: count })
      .onConflictDoUpdate({
        target: [numberSequence.letter, numberSequence.year],
        set: { lastIssued: sql`${numberSequence.lastIssued} + ${count}` },
      })
      .returning();
    return counted!.lastIssued;
  }
}
