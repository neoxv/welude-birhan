/** Used by measure-speed.sh, on a system that the command `fill` has filled. */
import { setTimeout as pause } from 'node:timers/promises';
import { TestClient } from '../apps/api/test/support/client.ts';
import { readCards } from '../apps/api/test/support/read-cards.ts';

const [site, password] = process.argv.slice(2) as [string, string];
/** The targets of the spec, in milliseconds. */
const [ANSWER, REPORT] = [1_000, 10_000];
const DOORS = 12;
const SCANS_EACH = 40;
let failed = false;

async function as(username: string): Promise<TestClient> {
  const browser = new TestClient(site);
  const { status } = await browser.post('/api/session', { username, password });
  if (status !== 201) throw new Error(`${username} cannot sign in: ${status}`);
  return browser;
}

async function timed<T extends { status: number }>(times: number[], request: () => Promise<T>) {
  const started = performance.now();
  const answer = await request();
  times.push(performance.now() - started);
  if (answer.status >= 300) throw new Error(`${answer.status} ${JSON.stringify(answer)}`);
  return answer;
}

function tell(what: string, times: number[], target: number) {
  const sorted = times.toSorted((a, b) => a - b);
  const at = (part: number) => Math.round(sorted[Math.ceil(sorted.length * part) - 1]!);
  const isMet = at(0.95) <= target;
  failed ||= !isMet;
  console.log(
    `${isMet ? 'ok' : 'TOO SLOW'}: ${times.length} ${what}: half within ${at(0.5)} ms, ` +
      `95% within ${at(0.95)} ms, all within ${at(1)} ms`,
  );
}

const officer = await as('example-hr-1');
const { items: sections } = (await officer.get('/api/sections')).body as {
  items: { id: string; name: string }[];
};

// A Session for everyone that begins now, and real cards for whoever comes.
const now = new Date(Date.now() + 3 * 3_600_000).toISOString();
const program = await officer.post('/api/attendance/programs', {
  name: 'Example of a busy door',
  sectionIds: sections.map(({ id }) => id),
});
const created = await officer.post('/api/attendance/sessions', {
  programId: program.body.id,
  ...{ date: now.slice(0, 10), time: now.slice(11, 16), location: 'Example hall' },
});
const session = `/api/attendance/sessions/${created.body.items[0].id}`;
await officer.post(`${session}/open`);
const records = await as('example-records-1');
const cards: string[] = [];
for (const { id } of sections) {
  const { items } = (await records.get(`/api/cards?sectionId=${id}`)).body;
  const personIds = items.slice(0, 100).map((person: { id: string }) => person.id);
  const { body } = await records.post('/api/cards/print', { personIds });
  for (const { codes } of await readCards(body)) cards.push(...codes.map(({ text }) => text));
}
if (cards.length < DOORS * SCANS_EACH) throw new Error(`Only ${cards.length} cards could be read`);

const texts = [
  ...['Tewodros', 'tedros', 'ge', 'mariam', 'Hayle Mikael', 'Gebre Mariam', 'Xyzabc', '0900 00'],
  ...['Sara Example', 'al'],
];
const searches: object[] = [
  ...texts.map((text) => ({ text })),
  {},
  { minAge: 18, maxAge: 30, gender: 'female' },
  { profile: 'incomplete' },
  { kind: 'member', status: 'active', category: 'regular' },
];

// 12 at the doors, 5 who search, 2 who watch the Session and 1 who makes reports: 20 at once.
const [scans, found, seen, meanwhile] = [[], [], [], []] as number[][] as [
  ...[number[], number[], number[], number[]],
];
let isBusy = true;
const others = [
  ...['example-records-1', 'example-records-2', 'example-records-3', 'example-hr-2'].map(as),
  as('example-hr-head'),
].map(async (signingIn, at) => {
  const browser = await signingIn;
  for (let index = at * 3; isBusy; index++) {
    const wanted = searches[index % searches.length]!;
    await timed(found, () => browser.post('/api/people/search', wanted));
    await pause(500);
  }
});
for (const username of ['example-hr-1', 'example-hr-2']) {
  others.push(
    (async () => {
      const browser = await as(username);
      while (isBusy) {
        await timed(seen, () => browser.get(session));
        await timed(seen, () => browser.get(`${session}/people`));
        await pause(1_000);
      }
    })(),
  );
}
const save = (browser: TestClient, format: string) =>
  browser.post('/api/reports/members/list/file', { format, withPersonalDetails: true });
others.push(
  (async () => {
    const browser = await as('example-hr-1');
    while (isBusy) {
      await timed(meanwhile, () => save(browser, 'xlsx'));
      await pause(3_000);
    }
  })(),
);
await Promise.all(
  Array.from({ length: DOORS }, async (_, door) => {
    const browser = await as(`example-door-${(door % 7) + 1}`);
    for (const text of cards.slice(door * SCANS_EACH, (door + 1) * SCANS_EACH)) {
      const { body } = await timed(scans, () => browser.post(`${session}/scans`, { text }));
      if (body.outcome !== 'checked_in') throw new Error(`A scan gave ${body.outcome}`);
      // Faster than people can pass a door.
      await pause(700);
    }
  }),
);
isBusy = false;
await Promise.all(others);
console.log('20 members of staff at once:');
tell('scans', scans, ANSWER);
tell('searches', found, ANSWER);
tell('looks at the Session', seen, ANSWER);
tell('Excel reports of everyone meanwhile', meanwhile, REPORT);

const alone: Record<string, number[]> = { csv: [], xlsx: [], pdf: [] };
for (const [format, times] of Object.entries(alone)) {
  for (let turn = 0; turn < 3; turn++) await timed(times, () => save(officer, format));
  tell(`reports of everyone as ${format}`, times, REPORT);
}

/** Searches by 20 members of staff at once, with a pause between two of the same person. */
async function searchByAll(rest: number): Promise<number[]> {
  const times: number[] = [];
  await Promise.all(
    Array.from({ length: 20 }, async (_, at) => {
      const browser = await as(['example-records-1', 'example-hr-2'][at % 2]!);
      await pause(Math.random() * rest);
      for (let index = 0; index < searches.length * 3; index++) {
        const wanted = searches[(index + at * 5) % searches.length]!;
        await timed(times, () => browser.post('/api/people/search', wanted));
        await pause(rest);
      }
    }),
  );
  return times;
}
tell('searches by 20 who read for a second in between', await searchByAll(1_000), ANSWER);
process.exitCode = failed ? 1 : 0;
// Not what the spec asks for, but it shows how much is left.
tell('searches by 20 who never pause', await searchByAll(0), ANSWER);
