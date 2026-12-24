import { type EnteredDate, recordDate } from '@wbssms/shared/calendar';
import { expect } from 'vitest';
import type { TestClient, TestResponse } from '../support/client.ts';
import {
  CHILD_FORM,
  FIRST_SEMESTER,
  HONORARY_FORM,
  PERMANENT_FORM,
  TRANSFER,
} from '../support/membership.ts';
import { answered, notDuplicates, SARA } from '../support/people.ts';
import { queryAsOwner } from '../support/postgres.ts';
import { check, HANA_ROW, peopleFile, rowsOf, type TypedPerson } from '../support/spreadsheets.ts';
import type { TestSystem } from '../support/system.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/**
 * The check of a row and the registration of the same person must come to the same result. The rows
 * are put together by chance, but always the same ones. Today is 11 Tahsas 2019.
 */

const TODAY = '2026-12-20';
const ROWS = 120;

/** What a birth date or an age in a row is in a request. */
function birthOf({ birthDate, estimatedAge }: TypedPerson) {
  const calendar = 'ethiopian';
  if (estimatedAge) {
    return recordDate({ calendar, precision: 'age', age: Number(estimatedAge) }, TODAY);
  }
  const [year, month, day] = String(birthDate).split('/').map(Number).reverse();
  const entered = day
    ? { calendar, precision: 'day', year, month, day }
    : month
      ? { calendar, precision: 'month', year, month }
      : { calendar, precision: 'year', year };
  return recordDate(entered as EnteredDate, TODAY);
}

function byChance(seed: number) {
  let state = seed;
  const chance = () => (state = (state * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
  const oneOf = <T>(values: readonly T[]): T => values[Math.floor(chance() * values.length)]!;
  return { chance, oneOf };
}

/** Few names and phones, so that many are alike, and birth dates around every limit. */
function someone({ chance, oneOf }: ReturnType<typeof byChance>): TypedPerson {
  const [day, year] = ['11/04', '12/04'].map((date) => [`${date}/2001`, `${date}/2019`]);
  const birthDates = [...day!, ...year!, '01/01/2000', '2000', '2001', '04/2001', '2019', '2020'];
  return {
    givenName: oneOf(['Hana', 'Hanna', 'Yonas', 'Samuel', 'Sara']),
    fatherName: oneOf(['Dawit', 'Dawitt', 'Girma']),
    grandfatherName: oneOf(['Alemu', 'Wolde']),
    gender: oneOf(['Female', 'Male']),
    ...(chance() < 0.2
      ? { estimatedAge: oneOf(['2', '3', '4', '17', '18', '40']) }
      : { birthDate: oneOf([...birthDates, '21/01/2009', '21/01/2010', '2015', '1975']) }),
    ...(chance() < 0.6 && { phone: oneOf(['0911000001', '0933000001']) }),
    ...(chance() < 0.5 && {
      guardianGivenName: oneOf(['Sara', 'Abebe']),
      guardianFatherName: 'Girma',
      guardianGrandfatherName: 'Wolde',
      ...(chance() < 0.7 && { guardianPhone: oneOf(['0933000001', '0911000001']) }),
    }),
    ...(chance() < 0.3 && {
      consentMethod: 'By phone',
      consentDate: oneOf(['01/01/2019', '11/04/2019', '12/04/2019']),
    }),
  };
}

function requestOf(row: TypedPerson, guardianId?: string) {
  const { givenName, fatherName, grandfatherName, gender, phone, consentDate } = row;
  const guardian = {
    kind: 'new',
    givenName: row.guardianGivenName,
    fatherName: row.guardianFatherName,
    grandfatherName: row.guardianGrandfatherName,
    phones: row.guardianPhone ? [row.guardianPhone] : [],
  };
  return {
    ...{ givenName, fatherName, grandfatherName },
    personal: { gender: String(gender).toLowerCase(), birthDate: birthOf(row) },
    contact: { phones: phone ? [phone] : [] },
    family: {
      ...(row.guardianGivenName && {
        guardian: { relative: guardianId ? { kind: 'existing', id: guardianId } : guardian },
      }),
      ...(consentDate && {
        consent: { method: 'phone', givenOn: birthOf({ birthDate: consentDate }).date },
      }),
    },
  };
}

const checkOne = async (officer: TestClient, row: TypedPerson) =>
  (await rowsOf(officer, (await check(officer, peopleFile(row))).id))[0];
const resultOf = ({ status, body }: TestResponse): string => (status === 201 ? 'ready' : body.code);

/** All that is recorded, except in the holding area, the audit log and the accounts. */
async function registerOf({ database }: TestSystem): Promise<unknown> {
  const tables = (await queryAsOwner(
    database,
    `SELECT format('%I.%I', schemaname, tablename) AS name FROM pg_tables
      WHERE schemaname IN ('people', 'membership', 'cards', 'attendance', 'settings') ORDER BY 1`,
  )) as { name: string }[];
  const contents = tables.map(
    ({ name }) => `SELECT '${name}', md5(string_agg(t::text, '|' ORDER BY t::text)) FROM ${name} t`,
  );
  return queryAsOwner(database, contents.join(' UNION ALL '));
}

test('any row is judged as its registration is', { timeout: 90_000 }, async ({ system }) => {
  const officer = await signInWith(system, { role: 'records_officer' });
  const luck = byChance(22);
  const seen = new Set<string>();
  for (let number = 0; number < ROWS; number++) {
    const row = someone(luck);
    const before = number % 20 === 0 && (await registerOf(system));
    const checked = await checkOne(officer, row);
    if (before) expect(await registerOf(system)).toEqual(before);

    const same = checked.duplicates.find(({ isSame }: { isSame: boolean }) => isSame);
    const request = requestOf(row, same?.person.id);
    const result = resultOf(await officer.post('/api/people', request));
    seen.add(result);

    const what = JSON.stringify(row);
    if (result === 'ready') expect(checked.state, what).toBe('ready');
    else if (result === 'duplicates.undecided') {
      expect(checked.state, what).toBe('duplicate');
      // Half of them turn out to be somebody else.
      if (luck.chance() < 0.5) {
        const { status } = await officer.post('/api/people', await answered(officer, request));
        expect(status, what).toBe(201);
      }
    } else {
      expect(checked.state, what).toBe('error');
      const codes = checked.problems.map(({ code }: { code: string }) => code);
      expect(codes, what).toContain(result);
    }
  }
  // Otherwise the rows have become too much alike to say anything.
  expect([...seen].sort()).toEqual([
    'duplicates.undecided',
    'family.consent_in_future',
    'family.guardian_required',
    'family.not_responsible',
    'family.phone_missing',
    'people.birth_date_in_future',
    'ready',
  ]);
});

const confirmed = { completionVerified: 'Yes', believerDeclared: 'Yes', bylawsAccepted: 'Yes' };
test.for<[category: string, columns: TypedPerson, form: object]>([
  ['Child', {}, CHILD_FORM],
  ['Candidate', { completionVerified: 'Yes' }, FIRST_SEMESTER],
  ['Candidate', { formerSchool: 'Example School', transferLetter: 'A/1' }, TRANSFER],
  ['Regular', confirmed, PERMANENT_FORM],
  ['Honorary', { honoraryDecision: 'MC/1' }, HONORARY_FORM],
])(
  'whoever becomes a %s today can do so with a Form at that age, and only then',
  { timeout: 60_000 },
  async ([category, columns, form], { system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    const ages: TypedPerson[] = [
      ...['11/04/2015', '12/04/2015', '11/04/2001', '12/04/2001', '2000', '2001', '1980'].map(
        (birthDate) => ({ birthDate }),
      ),
      ...['3', '4', '17', '18'].map((estimatedAge) => ({ birthDate: null, estimatedAge })),
    ];
    const results = new Set<boolean>();
    for (const [index, age] of ages.entries()) {
      const givenName = `${['Ba', 'De', 'Fi', 'Go', 'Ku', 'La', 'Me', 'Ni', 'Ro', 'Su', 'Ti'][index]}bel`;
      const row = { ...HANA_ROW, ...age, givenName, phone: '0911000009' };
      const checked = await checkOne(officer, {
        ...{ ...row, ...columns },
        ...{ category, yearJoined: '11/04/2019' },
      });
      const person = requestOf(row);
      const guardian = {
        isSomeoneElse: true,
        relative: {
          ...person.family.guardian!.relative,
          notDuplicateOf: await notDuplicates(officer, { as: 'relative', ...SARA }),
        },
      };
      const { status } = await officer.post('/api/members', {
        ...{ ...person, form },
        family: { guardian },
      });

      expect(checked.state === 'error', JSON.stringify(age)).toBe(status !== 201);
      results.add(status === 201);
    }
    expect(results).toEqual(new Set([true, false]));
  },
);
