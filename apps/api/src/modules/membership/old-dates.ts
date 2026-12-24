import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import { dateInAddisAbaba, type IsoDate, toEthiopian } from '@wbssms/shared/calendar';
import type { OldDatesToCheck } from '@wbssms/shared/follow-up';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { NoAccess, type User } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { pageOf } from '../../platform/pages.ts';
import { AuditTrail } from '../audit/index.ts';
import { LinkedPeople } from '../identity/index.ts';
import { People } from '../people/index.ts';
import { form, membership } from './tables.ts';

/** Whether an HR Head has to compare the date of a Form with the paper: it is of an earlier year. */
export const isOldDate = (filedOn: IsoDate, today: IsoDate): boolean =>
  toEthiopian(filedOn).year < toEthiopian(today).year;

/**
 * Old dates that one officer alone put on record. They decide the Member Number and the time as a
 * Regular Member, so an HR Head compares them with the papers. Nothing waits for it.
 */
@Injectable()
export class OldDates {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(People) private readonly people: People,
    @Inject(LinkedPeople) private readonly linkedPeople: LinkedPeople,
  ) {}

  /** Members with a date that nobody has compared yet, whoever has waited longest first. */
  async toCheck(access: Access, page: number, user: User): Promise<OldDatesToCheck> {
    const found = await this.database.connection
      .select({
        personId: membership.personId,
        form: { id: form.id, type: form.type, filedOn: form.filedOn, recordedAt: form.recordedAt },
      })
      .from(form)
      .innerJoin(membership, eq(membership.id, form.membershipId))
      .where(toBeChecked)
      .orderBy(asc(form.recordedAt), asc(membership.memberNumber), asc(form.filedOn));
    const forms = new Map<string, OldDatesToCheck['items'][number]['forms']>();
    for (const { personId, form: filed } of found) {
      const { recordedAt, ...rest } = filed;
      const recorded = { ...rest, recordedOn: dateInAddisAbaba(recordedAt) };
      forms.set(personId, [...(forms.get(personId) ?? []), recorded]);
    }
    const people = await this.people.stillThere([...forms.keys()], this.clock.today());
    const visible = [...forms.keys()]
      .map((id) => people.get(id)!)
      .filter((person) => access.may('follow_up.old_dates', person));
    const listed = pageOf(visible, page);
    const own = await this.linkedPeople.everyPersonOf(user.id);
    const other = listed.items.find(({ id }) => !own.has(id));
    // The same for everyone but themselves.
    const objection = other ? await this.linkedPeople.objectionToDeciding(user.id, other.id) : null;
    return {
      ...listed,
      items: listed.items.map((person) => ({
        ...person,
        forms: forms.get(person.id)!,
        blockedBy: own.has(person.id) ? ('own_record' as const) : objection,
      })),
    };
  }

  /** An HR Head has compared the date with the paper, and it is right. */
  async check(formId: string, access: Access, user: User): Promise<void> {
    await this.database.transaction(async () => {
      const [found] = await this.database.connection
        .select({ personId: membership.personId })
        .from(form)
        .innerJoin(membership, eq(membership.id, form.membershipId))
        .where(eq(form.id, formId));
      if (!found) throw nothingToCheck();
      const { personId } = found;
      await this.people.lock(personId);
      await this.people.requireFor(access, 'follow_up.old_dates', personId);
      if (await this.linkedPeople.objectionToDeciding(user.id, personId)) {
        throw new NoAccess(['follow_up.old_dates'], personId);
      }
      const checked = await this.database.connection
        .update(form)
        .set({ isDateToCheck: false })
        .where(and(eq(form.id, formId), toBeChecked))
        .returning({ id: form.id });
      if (checked.length === 0) throw nothingToCheck();
      await this.audit.recordEvent({
        action: 'membership.old_date_checked',
        recordType: 'membership.form',
        recordId: formId,
        personId,
      });
    });
  }
}

/** Without a Form that a correction set aside. */
const toBeChecked = and(eq(form.isDateToCheck, true), isNull(form.correctedIn));

const nothingToCheck = () =>
  new ApiError(
    HttpStatus.CONFLICT,
    'membership.nothing_to_check',
    'This date was compared with the paper already, or it was corrected',
  );
