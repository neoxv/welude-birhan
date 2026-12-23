import type { Page } from './test.ts';

export interface Names {
  givenName: string;
  fatherName: string;
  grandfatherName: string;
}

/** The tests of a worker share one register, so each registers people with names of its own. */
export const uniquePerson = (givenName: string): Names => {
  const letters = [...crypto.randomUUID().slice(0, 8)].map((digit) =>
    String.fromCharCode(97 + Number.parseInt(digit, 16)),
  );
  return { givenName, fatherName: `T${letters.join('')}`, grandfatherName: 'Bekele' };
};

/** Fills in what everyone needs. Someone born in 2001 E.C. or later also needs a guardian. */
export async function fillEssentials(
  page: Page,
  { givenName, fatherName, grandfatherName }: Names,
  birthYear: string,
  phone = '0911 23 45 67',
): Promise<void> {
  await page.getByLabel('Given name', { exact: true }).fill(givenName);
  await page.getByLabel("Father's name", { exact: true }).fill(fatherName);
  await page.getByLabel("Grandfather's name", { exact: true }).fill(grandfatherName);
  await page.getByLabel('Gender').selectOption('Female');
  const birth = page.getByRole('group', { name: 'Birth date' });
  await birth.getByLabel('How much is known').selectOption('Year only');
  await birth.getByLabel('Year').fill(birthYear);
  await page.getByLabel('Phone', { exact: true }).fill(phone);
}

export async function fillGuardian(
  page: Page,
  { givenName, fatherName, grandfatherName }: Names,
  phone = '',
): Promise<void> {
  await page.getByLabel('Their given name').fill(givenName);
  await page.getByLabel("Their father's name").fill(fatherName);
  await page.getByLabel("Their grandfather's name").fill(grandfatherName);
  await page.getByLabel('Their phone').fill(phone);
}
