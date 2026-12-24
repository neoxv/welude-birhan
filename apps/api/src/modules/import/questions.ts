import { inChunks } from '../../platform/database/chunks.ts';
import type { People } from '../people/index.ts';
import type { possibleDuplicate } from './tables.ts';

export type Question = typeof possibleDuplicate.$inferSelect;
type Asked = Pick<Question, 'rowId' | 'about' | 'personId' | 'otherRowId' | 'otherAs'>;

/**
 * The same questions, about the records that count today: a person may have been joined with another
 * record since the file was checked. What is stored keeps the id of that time.
 */
export async function aboutPresent<T extends Pick<Question, 'personId'>>(
  people: People,
  questions: readonly T[],
): Promise<T[]> {
  const ids = new Set(questions.flatMap(({ personId }) => personId ?? []));
  const present = new Map(
    await inChunks([...ids], async (some) => [...(await people.presentIds(some))]),
  );
  return questions.map((question) => ({
    ...question,
    personId: question.personId && (present.get(question.personId) ?? question.personId),
  }));
}

/** Puts those together that ask the same, because the people whom they are about are one by now. */
export function sameQuestions<T extends Asked>(questions: readonly T[]): T[][] {
  return [
    ...Map.groupBy(questions, ({ rowId, about, personId, otherRowId, otherAs }) =>
      [rowId, about, personId ?? `${otherAs} ${otherRowId}`].join(' '),
    ).values(),
  ];
}

/** The answer to questions that ask the same. Null if they were answered differently. */
export function commonAnswer(questions: readonly Pick<Question, 'answer'>[]): Question['answer'] {
  const [first, ...others] = questions;
  return others.every(({ answer }) => answer === first!.answer) ? first!.answer : null;
}

/** Whether the row is asked if its person is their own guardian. */
export const isOwn = ({ rowId, otherRowId }: Pick<Question, 'rowId' | 'otherRowId'>): boolean =>
  otherRowId === rowId;
