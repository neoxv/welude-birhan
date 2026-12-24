import pg from 'pg';
import { expect } from 'vitest';
import { untilWaiting } from '../support/audit.ts';
import { registerWithGuardian } from '../support/family.ts';
import { HANA } from '../support/people.ts';
import { test } from '../support/test.ts';
import { signInWith } from '../support/users.ts';

/**
 * A record that is joined with another one while somebody opens it: after it is known that they may
 * see it, and before it is read. Seeing the details of a child is logged in between, and waits here.
 */
test.for([
  ['the profile', ''],
  ['the details', '/details'],
  ['the family', '/family'],
])(
  '%s of a record that is joined meanwhile is not there any more',
  async ([, path], { system }) => {
    const officer = await signInWith(system, { role: 'records_officer' });
    const { child, guardian } = await registerWithGuardian(officer, HANA);

    const owner = new pg.Client({ connectionString: system.database.ownerUrl });
    await owner.connect();
    try {
      await owner.query('BEGIN; LOCK TABLE audit.entry IN SHARE MODE');
      const reading = officer.get(`/api/people/${child}${path}`);
      await untilWaiting(owner, 1);
      // Into anyone. What else a merge does makes no difference here.
      await owner.query('UPDATE people.person_record SET merged_into = $2 WHERE id = $1', [
        ...[child, guardian],
      ]);
      await owner.query('COMMIT');
      const { status, body } = await reading;
      expect([status, body.code]).toEqual([409, 'people.merged']);
    } finally {
      await owner.end();
    }
  },
);
