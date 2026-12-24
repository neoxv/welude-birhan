import type { AgeBand } from '@wbssms/shared/settings';
import type { TestClient } from './client.ts';
import { CHILDREN, YOUTH } from './users.ts';

export const JUNIORS = '6f0c1f0e-3f0a-4a53-9d0b-0d6c3f1f0002';
export const INTERMEDIATES = '6f0c1f0e-3f0a-4a53-9d0b-0d6c3f1f0003';
export const ADULTS = '6f0c1f0e-3f0a-4a53-9d0b-0d6c3f1f0005';
/** From the youngest to the oldest. */
export const SECTIONS = [CHILDREN, JUNIORS, INTERMEDIATES, YOUTH, ADULTS] as const;

type Ages = [minAge: number, maxAge: number | null];

/** The ages of the five Sections, from the youngest to the oldest. */
export const bands = (...ages: [Ages, Ages, Ages, Ages, Ages]): AgeBand[] =>
  ages.map(([minAge, maxAge], index) => ({ sectionId: SECTIONS[index]!, minAge, maxAge }));

/** Youth up to 35 instead of 30. */
export const YOUTH_TO_35 = bands([4, 10], [11, 14], [15, 18], [19, 35], [36, null]);

/** The ages of each Section today, such as `{ Youth: '19-30', Adults: '31+' }`. */
export async function agesToday(browser: TestClient): Promise<Record<string, string>> {
  const { items } = (await browser.get('/api/sections')).body as {
    items: { name: string; minAge: number; maxAge: number | null }[];
  };
  return Object.fromEntries(
    items.map(({ name, minAge, maxAge }) => [
      name,
      maxAge === null ? `${minAge}+` : `${minAge}-${maxAge}`,
    ]),
  );
}
