/**
 * Fills an empty system with a made-up school: `fill [username] [how many people]`. For trying the
 * system out and for measuring its speed, never for one that will hold real people. It creates the first
 * System Administrator itself, as the setup command does, and refuses if there is one already. So it
 * cannot touch a system that anybody uses.
 */
import { MAX_IMPORT_ROWS } from '@wbssms/shared/import';
import { createApp } from '../create-app.ts';
import { Accounts } from '../modules/identity/index.ts';
import { SystemClock } from '../platform/clock.ts';
import { momentAt } from '@wbssms/shared/calendar';
import { askCredentials, fail } from './account-command.ts';
import { MadeUpSchool, MovableClock } from './fill/made-up-school.ts';

/** With fewer, some Sections or Statuses would have nobody. */
const LEAST = 100;

await fill();

async function fill(): Promise<void> {
  const size = Number(process.argv[3] ?? MAX_IMPORT_ROWS);
  if (!Number.isInteger(size) || size < LEAST || size > MAX_IMPORT_ROWS) {
    return fail(`The number of people must be from ${LEAST} to ${MAX_IMPORT_ROWS}.`);
  }
  const given = await askCredentials();
  if (!given) return;
  const { config, credentials } = given;
  if (credentials.username.startsWith('example-')) {
    return fail(
      'Choose a username that does not begin with "example-", as those of the made-up staff do.',
    );
  }

  const present = new SystemClock();
  const clock = new MovableClock(present.now());
  const app = await createApp(config, clock);
  try {
    const accounts = app.get(Accounts);
    clock.set(momentAt(MadeUpSchool.firstDay(present.today()), '08:00'));
    if (!(await accounts.createFirstSystemAdministrator(credentials))) {
      return fail(
        'The system already has a System Administrator, so somebody uses it. Nothing was changed.',
      );
    }
    clock.set(present.now());
    await app.listen(0, '127.0.0.1');
    const school = new MadeUpSchool(app, clock, await app.getUrl(), credentials, console.log);
    const { people, checkIns } = await school.live(size);
    clock.set(present.now());
    // So that the System Administrator sets up two-step sign-in with an app of their own.
    await accounts.restoreSystemAdministrator(credentials);
    console.log(
      [
        `Done. The system has ${people} made-up people, with ${checkIns} check-ins in 12 weeks.`,
        'You can sign in as any of these users, all with the password that you have typed:',
        ...school.usernames.map(({ username, role }) => `  ${username} (${role})`),
        'Never enter anything real into this system. Delete it, and start a new one for real people.',
      ].join('\n'),
    );
  } finally {
    await app.close();
  }
}
