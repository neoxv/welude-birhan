import { z } from 'zod';
import { Names, PersonSummary } from './people.ts';

/** How many cards one file may hold: 100 sheets of paper. */
export const MAX_CARDS_IN_FILE = 1_000;

/** The code on somebody's card, without what the QR code holds, which only the printed card shows. */
export const CardCode = z.object({
  id: z.uuid(),
  issuedAt: z.iso.datetime(),
  /** Null as long as the code works. */
  cancelledAt: z.iso.datetime().nullable(),
});
export type CardCode = z.infer<typeof CardCode>;

export const CardOfPerson = z.object({
  /** Whether a card can be printed: only for Learners, and for Members who have not left. */
  canPrint: z.boolean(),
  /** The latest one. Null if they never had any. Printing gives one to whoever has none that works. */
  code: CardCode.nullable(),
  /**
   * How many other cards work as well: someone whose two records were joined may still have two.
   * Cancelling the code stops them all.
   */
  otherCards: z.int(),
});
export type CardOfPerson = z.infer<typeof CardOfPerson>;

/** Names the code that was on the screen, in case the person has another one by now. */
export const CodeToCancel = z.object({ codeId: z.uuid() });
export type CodeToCancel = z.infer<typeof CodeToCancel>;

export const CardHoldersQuery = z.object({ sectionId: z.uuid() });
export type CardHoldersQuery = z.infer<typeof CardHoldersQuery>;

/** Someone for whom a card can be printed, with what it says. */
export const CardHolder = Names.extend({
  ...PersonSummary.pick({ id: true, sectionId: true, memberNumber: true }).shape,
  code: CardCode.nullable(),
});
export type CardHolder = z.infer<typeof CardHolder>;

/** Everyone in a Section for whom a card can be printed, ordered by name. */
export const CardHolders = z.object({ items: z.array(CardHolder) });
export type CardHolders = z.infer<typeof CardHolders>;

/** The cards are laid out in the order of the people. */
export const PrintCards = z.object({
  personIds: z
    .array(z.uuid())
    .min(1)
    .max(MAX_CARDS_IN_FILE)
    .refine((ids) => new Set(ids).size === ids.length, 'must name each person once'),
});
export type PrintCards = z.infer<typeof PrintCards>;
