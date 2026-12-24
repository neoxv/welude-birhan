import { Inject, Injectable } from '@nestjs/common';
import type {
  CalledOff,
  DecisionDetails,
  DecisionKind,
  TimelineItem,
} from '@wbssms/shared/decisions';
import type { FormType } from '@wbssms/shared/membership';
import { eq } from 'drizzle-orm';
import { Clock } from '../../platform/clock.ts';
import { Database } from '../../platform/database/database.ts';
import { isReplaced, type Period, withoutPlans } from '../../platform/database/periods.ts';
import { SectionMoves } from '../people/index.ts';
import { Memberships } from './memberships.ts';
import { Periods, isByAge } from './periods.ts';
import { calledOff, decision, form } from './tables.ts';

/** How the Status, Category and Section of a person went on from one day to the next. */
@Injectable()
export class Timelines {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Memberships) private readonly memberships: Memberships,
    @Inject(Periods) private readonly periods: Periods,
    @Inject(SectionMoves) private readonly sectionMoves: SectionMoves,
  ) {}

  /**
   * Everything on record, the latest first. The caller decides what the user may see of it. Without
   * `withPlans` it is as if nothing were planned.
   */
  async of(
    personId: string,
    { withPlans }: { withPlans: boolean },
  ): Promise<Required<TimelineItem>[]> {
    const membershipId = await this.memberships.idOf(personId);
    const today = this.clock.today();
    const visible: Visible = (periods) => (withPlans ? periods : withoutPlans(periods, today));
    const items = [
      ...(membershipId ? await this.#ofMembership(membershipId, visible) : []),
      ...(await this.#ofSections(personId, visible)),
    ];
    return items.sort(
      (one, other) =>
        other.startsOn.localeCompare(one.startsOn) ||
        order.indexOf(one.kind) - order.indexOf(other.kind) ||
        // What took the place of something else on the same day comes first.
        Number(one.isReplaced) - Number(other.isReplaced),
    );
  }

  async #ofMembership(membershipId: string, visible: Visible): Promise<Required<TimelineItem>[]> {
    const forms = await this.database.connection
      .select({ id: form.id, type: form.type })
      .from(form)
      .where(eq(form.membershipId, membershipId));
    const decisions = await this.database.connection
      .select({
        id: decision.id,
        terminationReasonId: decision.terminationReasonId,
        reason: decision.reason,
        decisionReference: decision.decisionReference,
        letterReference: decision.letterReference,
      })
      .from(decision)
      .where(eq(decision.membershipId, membershipId));
    const withdrawn = await this.database.connection
      .select({
        id: calledOff.decisionId,
        reason: calledOff.reason,
        decisionReference: calledOff.decisionReference,
      })
      .from(calledOff)
      .innerJoin(decision, eq(decision.id, calledOff.decisionId))
      .where(eq(decision.membershipId, membershipId));
    const typeOf = new Map(forms.map(({ id, type }) => [id, type]));
    const saidIn = new Map(decisions.map(({ id, ...said }) => [id, said]));
    const calledOffWith = new Map(withdrawn.map(({ id, ...said }) => [id, said]));

    const statuses = visible(await this.periods.statuses(membershipId));
    const categories = visible(await this.periods.categories(membershipId));
    return [
      ...statuses.map((period) => ({
        ...period,
        ...{ kind: 'status' as const, value: period.status, cameOfAge: false },
      })),
      ...categories.map((period) => ({
        ...period,
        ...{ kind: 'category' as const, value: period.category, cameOfAge: isByAge(period) },
      })),
    ].flatMap((period, _, all) => {
      const { kind, value, cameOfAge, changeId, formId, decisionId, replacedBy } = period;
      const isAutomatic =
        cameOfAge ||
        all.some(
          (other) =>
            other.kind === kind && other.changeId === changeId && other.startsOn < period.startsOn,
        );
      // It would only repeat that the period before it ended in another way, or never applied. But the
      // Category was in force until a Termination from before the 18th birthday was recorded, or until
      // a wrong birth date was corrected.
      const wasInForce = cameOfAge && (!replacedBy || saidIn.has(replacedBy));
      if (isAutomatic && isReplaced(period) && !wasInForce) return [];
      return itemOf(period, kind, value, {
        isAutomatic,
        form: (formId && !isAutomatic && typeOf.get(formId)) || null,
        decision: (decisionId && !isAutomatic && saidIn.get(decisionId)) || null,
        calledOff: (decisionId && calledOffWith.get(decisionId)) || null,
      });
    });
  }

  async #ofSections(personId: string, visible: Visible): Promise<Required<TimelineItem>[]> {
    const periods = visible(await this.sectionMoves.history(personId));
    return periods.map((period) => {
      const { reason, decisionReference, decidedAt, calledOff } = period;
      const said = { reason, decisionReference, terminationReasonId: null, letterReference: null };
      return itemOf(period, 'section', period.sectionId, {
        ...{ isAutomatic: false, form: null, decision: decidedAt ? said : null },
        calledOff: calledOff && {
          reason: calledOff.reason,
          decisionReference: calledOff.decisionReference,
        },
      });
    });
  }
}

/** Leaves out what the user must not know to be planned. */
type Visible = <T extends Period>(periods: T[]) => T[];

const order: readonly DecisionKind[] = ['status', 'category', 'section'];

function itemOf(
  period: { id: string; startsOn: string; endsOn: string | null },
  kind: DecisionKind,
  value: string,
  rest: {
    isAutomatic: boolean;
    form: FormType | null;
    decision: DecisionDetails | null;
    calledOff: CalledOff | null;
  },
): Required<TimelineItem> {
  const { id, startsOn } = period;
  const never = isReplaced(period);
  return {
    ...{ id, kind, value, startsOn, endsOn: never ? null : period.endsOn, isReplaced: never },
    ...rest,
  };
}
