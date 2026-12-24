import type { ImportDuplicateReason } from '@wbssms/shared/import';
import { paperIdKey } from '@wbssms/shared/membership';
import { isLikeMemberNumber } from '@wbssms/shared/settings';
import type { Memberships } from '../membership/index.ts';

/**
 * How many people a row lists as possibly the same. A row that was copied down a whole column
 * resembles thousands, which nobody could read and no memory could hold.
 */
export const MOST_ALIKE = 20;

/** Someone who resembles another, by what a file knows about them. */
export interface Match {
  id: string;
  reasons: ImportDuplicateReason[];
}

/** Who has which old paper ID or Member Number, by `paperIdKey`. */
export class Papers {
  readonly #holders = new Map<string, Match[]>();

  constructor(onRecord: Awaited<ReturnType<Memberships['papers']>>) {
    for (const { personId, memberNumber, oldPaperId } of onRecord) {
      this.add(memberNumber, personId, 'member_number');
      if (oldPaperId) this.add(oldPaperId, personId, 'old_paper_id');
    }
  }

  add(paper: string, id: string, reason: ImportDuplicateReason): void {
    const key = paperIdKey(paper);
    if (!key) return;
    const holders = this.#holders.get(key) ?? [];
    // Someone whose two records were joined may have the same paper from both.
    if (holders.some((holder) => holder.id === id && holder.reasons.includes(reason))) return;
    // One more than are listed says that there are more.
    if (holders.length <= MOST_ALIKE) holders.push({ id, reasons: [reason] });
    this.#holders.set(key, holders);
  }

  holdersOf(paper: string | undefined): Match[] {
    return (paper && this.#holders.get(paperIdKey(paper))) || [];
  }

  /** Whether it is written like a Member Number that nobody has. */
  isOnlyLikeNumber(paper: string | undefined): boolean {
    const isNumber = (match: Match) => match.reasons.includes('member_number');
    return !!paper && isLikeMemberNumber(paper) && !this.holdersOf(paper).some(isNumber);
  }
}

/** Everyone in either, once and with all reasons. */
export function together(some: readonly Match[], others: readonly Match[]): Match[] {
  const all = new Map(some.map((match) => [match.id, match]));
  for (const { id, reasons } of others) {
    all.set(id, { id, reasons: [...(all.get(id)?.reasons ?? []), ...reasons] });
  }
  return [...all.values()];
}
