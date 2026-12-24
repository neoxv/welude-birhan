import type { Role } from '@wbssms/shared/identity';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { TestClient } from '../support/client.ts';
import { ExampleModule } from '../support/example-module.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';
import { CHILDREN, signInWith, YOUTH } from '../support/users.ts';

const roles = [
  ...['system_administrator', 'records_officer', 'hr_officer', 'hr_head'],
  ...['attendance_operator', 'section_head', 'auditor'],
] as Role[];

/**
 * The access table of the spec, with the roles in the order above:
 * `x` for the whole school, `s` for the user's own Section, `-` for no access.
 */
const table = {
  //                          SA RO HO HH AO SH AU
  'basic_details.view': '      x  x  x  x  -  s  -',
  'basic_details.edit': '      -  x  x  -  -  -  -',
  'personal_details.view': '   -  x  x  x  -  s  -',
  'personal_details.edit': '   -  x  x  -  -  -  -',
  'spiritual_details.view': '  -  -  x  x  -  -  -',
  'spiritual_details.edit': '  -  -  x  -  -  -  -',
  // Not in the spec's table: why someone was suspended or left is for HR only.
  'decision_details.view': '   -  -  x  x  -  -  -',
  'people.register': '         -  x  x  -  -  -  -',
  'duplicates.resolve': '      -  x  -  -  -  -  -',
  'import.upload': '           -  x  x  -  -  -  -',
  'import.commit': '           -  x  -  -  -  -  -',
  'decisions.record': '        -  -  -  x  -  -  -',
  'departures.record': '       -  -  x  -  -  -  -',
  'memberships.correct': '     -  -  -  x  -  -  -',
  'follow_up.turned_18': '     -  x  -  -  -  -  -',
  'follow_up.ages': '          -  x  x  -  -  -  -',
  'follow_up.guardians': '     -  x  x  -  -  -  -',
  'follow_up.probations': '    -  -  x  -  -  -  -',
  'follow_up.sections': '      -  -  -  x  -  -  -',
  'follow_up.old_dates': '     -  -  -  x  -  -  -',
  'cards.manage': '            -  x  x  -  -  -  -',
  'programs.manage': '         -  -  x  -  -  -  -',
  'sessions.run': '            -  -  x  -  x  s  -',
  // Story 98: whoever takes attendance does not also correct it afterwards.
  'attendance.correct': '      -  -  x  -  -  -  -',
  'reports.view': '            -  x  x  x  -  s  -',
  'reports.view_totals': '     -  x  x  x  -  s  x',
  'audit_log.view': '          -  -  -  -  -  -  x',
  'users.manage': '            x  -  -  -  -  -  -',
  'settings.manage': '         x  -  -  -  -  -  -',
  'settings.view_history': '   x  -  -  -  -  -  x',
};

let system: TestSystem;
beforeAll(async () => {
  system = await startTestSystem({ modules: [ExampleModule] });
});
afterAll(() => system.stop());

/** Which Sections the user reaches with each permission; undefined where they are refused. */
async function reach(browser: TestClient) {
  const reached: Record<string, { wholeSchool: boolean; sections: unknown }> = {};
  for (const permission of Object.keys(table)) {
    const wholeSchool = await browser.get(`/api/example/${permission}`);
    const inSection = await browser.get(`/api/example/${permission}/in-section`);
    for (const { status } of [wholeSchool, inSection]) expect([200, 403]).toContain(status);
    reached[permission] = {
      wholeSchool: wholeSchool.status === 200,
      sections: inSection.body.sections,
    };
  }
  return reached;
}

describe('each role can do what the access table says and nothing else', () => {
  test.each(roles.map((role, column) => ({ role, column })))('$role', async ({ role, column }) => {
    const browser = await signInWith(
      system,
      role === 'section_head' ? { role, sectionId: YOUTH } : { role },
    );

    const expected = Object.entries(table).map(([permission, row]) => {
      const cell = row.trim().split(/\s+/)[column];
      return [
        permission,
        {
          wholeSchool: cell === 'x',
          sections: cell === 'x' ? 'all' : cell === 's' ? [YOUTH] : undefined,
        },
      ];
    });
    expect(await reach(browser)).toEqual(Object.fromEntries(expected));
  });
});

test('a user without a role can do nothing', async () => {
  const reached = Object.values(await reach(await signInWith(system)));

  expect(reached.every(({ wholeSchool, sections }) => !wholeSchool && !sections)).toBe(true);
});

test('several roles combine, and each keeps its own scope', async () => {
  const browser = await signInWith(
    system,
    { role: 'section_head', sectionId: YOUTH },
    { role: 'section_head', sectionId: CHILDREN },
    { role: 'attendance_operator' },
    { role: 'auditor' },
  );

  const reached = await reach(browser);

  expect(reached['personal_details.view']?.wholeSchool).toBe(false);
  expect(new Set(reached['personal_details.view']?.sections as string[])).toEqual(
    new Set([YOUTH, CHILDREN]),
  );
  expect(reached['sessions.run']).toEqual({ wholeSchool: true, sections: 'all' });
  expect(reached['audit_log.view']?.wholeSchool).toBe(true);
  expect(reached['spiritual_details.view']?.sections).toBeUndefined();
});

test('a Section limits any role that is granted with one', async () => {
  const browser = await signInWith(system, { role: 'hr_officer', sectionId: CHILDREN });

  expect((await reach(browser))['spiritual_details.edit']).toEqual({
    wholeSchool: false,
    sections: [CHILDREN],
  });
});
