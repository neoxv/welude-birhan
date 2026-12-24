import { inArray, or, type SQL } from 'drizzle-orm';
import type { Lists } from '../settings/index.ts';
import { familyTie } from './tables.ts';

type Tie = Pick<typeof familyTie.$inferSelect, 'isPrimaryGuardian' | 'relationshipId'>;

/** What the rules know of relationships. */
export interface Relationships {
  /** The relationship of a guardian, for whom no other one was chosen. */
  guardian: string;
  /** Whether the relative looks after the person: as primary guardian, or as parent or guardian. */
  isResponsible: (tie: Tie) => boolean;
  /** The same in a query of `family_tie`. */
  areResponsible: SQL;
  /** Whether each of the two is that to the other, such as spouses and siblings. */
  isMutual: (tie: Tie) => boolean;
}

/** These relationships are fixed, so an administrator cannot retire them. */
export async function relationshipsIn(lists: Lists): Promise<Relationships> {
  const { relationships } = await lists.all();
  const idOf = (code: string) => relationships.find((item) => item.code === code)!.id;
  const guardian = idOf('guardian');
  const responsible = [guardian, idOf('parent')];
  const mutual = [idOf('spouse'), idOf('sibling')];
  return {
    guardian,
    isResponsible: ({ isPrimaryGuardian, relationshipId }) =>
      isPrimaryGuardian || responsible.includes(relationshipId),
    areResponsible: or(
      familyTie.isPrimaryGuardian,
      inArray(familyTie.relationshipId, responsible),
    )!,
    isMutual: ({ isPrimaryGuardian, relationshipId }) =>
      !isPrimaryGuardian && mutual.includes(relationshipId),
  };
}
