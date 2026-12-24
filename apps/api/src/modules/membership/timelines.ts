import { Inject, Injectable } from '@nestjs/common';
import type { DecisionDetails, DecisionKind, TimelineItem } from '@wbssms/shared/decisions';
import type { FormType } from '@wbssms/shared/membership';
import { eq } from 'drizzle-orm';
import { Database } from '../../platform/database/database.ts';
import { isReplaced } from '../../platform/database/periods.ts';
import { SectionMoves } from '../people/index.ts';
import { Memberships } from './memberships.ts';
import { Periods } from './periods.ts';
import { decision, form } from './tables.ts';

/** How the Status, Category and Section of a person went on from one day to the next. */
@Injectable()
export class Timelines {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Memberships) private readonly memberships: Memberships,
    @Inject(Periods) private readonly periods: Periods,
    @Inject(SectionMoves) private readonly sectionMoves: SectionMoves,
  ) {}

  /** Everything on record, the latest first. The caller decides what the user may see of it. */
  async of(personId: string): Promise<Required<TimelineItem>[]> {
    const membershipId = await this.memberships.idOf(personId);
    const items = [
      ...(membershipId ? await this.#ofMembership(membershipId) : []),
      ...(await this.#ofSections(personId)),
    ];
    return items.sort(
      (one, other) =>
        other.startsOn.localeCompare(one.startsOn) ||
        order.indexOf(one.kind) - order.indexOf(other.kind) ||
        // What took the place of something else on the same day comes first.
        Number(one.isReplaced) - Number(other.isReplaced),
    );
  }

  async #ofMembership(membershipId: string): Promise<Required<TimelineItem>[]> {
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
    const typeOf = new Map(forms.map(({ id, type }) => [id, type]));
    const saidIn = new Map(decisions.map(({ id, ...said }) => [id, said]));

    const statuses = await this.periods.statuses(membershipId);
    const categories = await this.periods.categories(membershipId);
    return [
      ...statuses.map((period) => ({ ...period, kind: 'status' as const, value: period.status })),
      ...categories.map((period) => ({
        ...period,
        ...{ kind: 'category' as const, value: period.category },
      })),
    ].flatMap((period, _, all) => {
      const { kind, value, changeId, formId, decisionId } = period;
      const cameOfAge = kind === 'category' && !formId && !decisionId;
      const isAutomatic =
        cameOfAge ||
        all.some(
          (other) =>
            other.kind === kind && other.changeId === changeId && other.startsOn < period.startsOn,
        );
      // It would only repeat that the period before it ended in another way, or never applied.
      if (isAutomatic && isReplaced(period)) return [];
      return itemOf(period, kind, value, {
        isAutomatic,
        form: (formId && !isAutomatic && typeOf.get(formId)) || null,
        decision: (decisionId && !isAutomatic && saidIn.get(decisionId)) || null,
      });
    });
  }

  async #ofSections(personId: string): Promise<Required<TimelineItem>[]> {
    const periods = await this.sectionMoves.history(personId);
    return periods.map((period) => {
      const { reason, decisionReference, decidedAt } = period;
      const said = { reason, decisionReference, terminationReasonId: null, letterReference: null };
      return itemOf(period, 'section', period.sectionId, {
        ...{ isAutomatic: false, form: null, decision: decidedAt ? said : null },
      });
    });
  }
}

const order: readonly DecisionKind[] = ['status', 'category', 'section'];

function itemOf(
  period: { id: string; startsOn: string; endsOn: string | null },
  kind: DecisionKind,
  value: string,
  rest: { isAutomatic: boolean; form: FormType | null; decision: DecisionDetails | null },
): Required<TimelineItem> {
  const { id, startsOn } = period;
  const never = isReplaced(period);
  return {
    ...{ id, kind, value, startsOn, endsOn: never ? null : period.endsOn, isReplaced: never },
    ...rest,
  };
}
