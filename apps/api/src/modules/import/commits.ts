import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ImportCommitted } from '@wbssms/shared/import';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { User } from '../../platform/access.ts';
import { Clock } from '../../platform/clock.ts';
import { forChunks, inChunks } from '../../platform/database/chunks.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail, type Changes } from '../audit/index.ts';
import { Memberships, MembersOnPaper } from '../membership/index.ts';
import { Duplicates, MassRegistration, People } from '../people/index.ts';
import { type CommitPlan, CommitPlanner, type RowToCommit } from './commit-plan.ts';
import { CommitRules } from './commit-rules.ts';
import { Identities, party } from './identities.ts';
import { commitShown, Imports } from './imports.ts';
import { Papers } from './papers.ts';
import { aboutPresent } from './questions.ts';
import { inOrder, pauses } from './row-checks.ts';
import { commit, possibleDuplicate, row } from './tables.ts';

/** Lets rows of a file enter the register. */
@Injectable()
export class Commits {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Imports) private readonly imports: Imports,
    @Inject(Duplicates) private readonly duplicates: Duplicates,
    @Inject(People) private readonly people: People,
    @Inject(MassRegistration) private readonly registration: MassRegistration,
    @Inject(MembersOnPaper) private readonly members: MembersOnPaper,
    @Inject(Memberships) private readonly memberships: Memberships,
    @Inject(CommitRules) private readonly rules: CommitRules,
  ) {}

  /**
   * Commits the rows with these numbers in one transaction, so that all of it is saved or nothing.
   * The register may have changed since the check. So every rule is asked again, and a row that no
   * longer fits goes back to the officer, while the others enter. Whoever is in the register by an
   * earlier commit, such as that of a request whose answer was lost, is only counted.
   *
   * Nobody else can record people until it ends. Members come last, because everyone who files a Form
   * waits for the count of their letter and year.
   */
  async commit(batchId: string, numbers: readonly number[], user: User): Promise<ImportCommitted> {
    await this.imports.batch(batchId);
    return this.duplicates.recording(async () => {
      const known = await this.duplicates.known();
      const { connection } = this.database;
      const all = await connection
        .select({
          id: row.id,
          number: row.number,
          state: row.state,
          personId: row.personId,
          guardianId: row.guardianId,
          notices: row.notices,
        })
        .from(row)
        .where(eq(row.batchId, batchId))
        .orderBy(asc(row.number))
        // Two commits of the same rows, or an answer about one of them, come one after the other.
        .for('no key update');
      const wanted = new Set(numbers);
      const chosen = all.filter(({ number }) => wanted.has(number));
      const ready = chosen.filter(({ state }) => state === 'ready');
      const identities = new Identities(all, await this.#questionsIn(batchId));
      const groupOf = ({ id }: { id: string }) => identities.groupOf(party('person', id));
      const groups = new Set(ready.map(groupOf));
      const earlier = all.filter(
        (each) =>
          each.state === 'committed' &&
          !each.notices.includes('membership_not_taken') &&
          groups.has(groupOf(each)),
      );
      const plan = await this.#plan(ready, earlier, { identities, known, user });
      const saved = plan.settled.length > 0 ? await this.#save(batchId, plan, user) : null;
      await this.#sendBack(plan);

      const wrong = new Set(plan.wrong.map(({ row: { id } }) => id));
      const open = new Set(plan.open.map(({ row: { id } }) => id));
      const settled = new Set(plan.settled.map(({ row: { id } }) => id));
      return {
        commit: saved,
        before: chosen.filter(({ state }) => state === 'committed').length,
        waiting: chosen.flatMap(({ id, number, state }) =>
          state === 'committed' || settled.has(id)
            ? []
            : [{ number, state: wrong.has(id) ? 'error' : open.has(id) ? 'duplicate' : state }],
        ),
      };
    });
  }

  async #questionsIn(batchId: string) {
    const found = await this.database.connection
      .select({
        rowId: possibleDuplicate.rowId,
        about: possibleDuplicate.about,
        personId: possibleDuplicate.personId,
        otherRowId: possibleDuplicate.otherRowId,
        otherAs: possibleDuplicate.otherAs,
        isSame: possibleDuplicate.isSame,
        answer: possibleDuplicate.answer,
      })
      .from(possibleDuplicate)
      .innerJoin(row, eq(row.id, possibleDuplicate.rowId))
      .where(
        and(
          eq(row.batchId, batchId),
          sql`(${possibleDuplicate.isSame} OR ${possibleDuplicate.answer} IS NOT NULL)`,
        ),
      );
    // Two records cannot be joined from here on, because that needs the lock on the register too.
    return aboutPresent(this.people, found);
  }

  async #withRecords(rows: readonly { id: string; number: number }[]): Promise<RowToCommit[]> {
    const found = await inChunks(rows, (some) =>
      this.database.connection
        .select({ id: row.id, number: row.number, record: row.record })
        .from(row)
        .where(
          inArray(
            row.id,
            some.map(({ id }) => id),
          ),
        )
        .orderBy(asc(row.number)),
    );
    return found.map(({ record, ...rest }) => ({ ...rest, record: record! }));
  }

  async #plan(
    ready: readonly { id: string; number: number }[],
    earlier: readonly { id: string; number: number }[],
    {
      identities,
      known,
      user,
    }: {
      identities: Identities;
      known: Awaited<ReturnType<Duplicates['known']>>;
      user: User;
    },
  ): Promise<CommitPlan> {
    const rows = await this.#withRecords(ready);
    const before = (await this.#withRecords(earlier)).filter(({ record }) => record.member);
    const onRecord = rows.flatMap(({ id }) =>
      [party('person', id), party('guardian', id)].flatMap((who) => identities.onRecord(who) ?? []),
    );
    const locked = await this.registration.lock([...new Set(onRecord)].sort());
    const rules = await this.rules.prepare(user.id);
    const papers = new Papers(await this.memberships.papers());
    const planner = new CommitPlanner(identities, locked, known, papers, rules, pauses());
    return planner.plan(rows, before);
  }

  async #save(batchId: string, plan: CommitPlan, user: User) {
    const { settled, newcomers, relatives, members, others } = plan;
    const registered = settled.filter(({ outcome }) => outcome === 'registered').length;
    const saved = {
      ...{ id: randomUUID(), batchId, committedAt: this.clock.now() },
      ...{ committedBy: user.id, committedByUsername: user.username },
      ...{ rows: settled.length, registered, onRecord: settled.length - registered },
      guardians: relatives.length,
    };
    const { connection } = this.database;
    await connection.insert(commit).values(saved);
    await forChunks(settled, (some) =>
      connection.execute(sql`
        UPDATE ${row} SET state = 'committed', commit_id = ${saved.id},
          person_id = entered.person_id, guardian_id = entered.guardian_id, outcome = entered.outcome
        FROM unnest(
          ${sql.param(some.map((each) => each.row.id))}::uuid[],
          ${sql.param(some.map((each) => each.personId))}::uuid[],
          ${sql.param(some.map((each) => each.guardianId))}::uuid[],
          ${sql.param(some.map((each) => each.outcome))}::text[]
        ) entered (row_id, person_id, guardian_id, outcome)
        WHERE ${row}.id = entered.row_id`),
    );
    const withNotices = settled.filter(({ notices }) => notices.length > 0);
    for (const alike of Map.groupBy(withNotices, ({ notices }) => notices.join(' ')).values()) {
      const added = sql.param(alike[0]!.notices);
      await forChunks(alike, (some) =>
        connection
          .update(row)
          .set({ notices: sql`${row.notices} || ${added}::text[]` })
          .where(
            inArray(
              row.id,
              some.map((each) => each.row.id),
            ),
          ),
      );
    }
    const details = await this.registration.record({ newcomers, relatives, others });
    const standing = await this.members.record(members);
    await this.#log(batchId, plan, details, standing);
    await this.audit.recordChange({
      action: 'import.rows_committed',
      recordType: 'import.batch',
      recordId: batchId,
      details: {
        rows: saved.rows,
        registered,
        onRecord: saved.onRecord,
        guardians: saved.guardians,
      },
    });
    return commitShown(saved);
  }

  /**
   * One entry for each person who is new, with everything that was recorded about them, or thousands
   * of people would fill the log. The file, which is kept, says the rest: each entry has the row.
   */
  async #log(
    batchId: string,
    { newcomers, relatives, members }: CommitPlan,
    details: ReadonlyMap<string, Changes>,
    standing: ReadonlyMap<string, Changes>,
  ): Promise<void> {
    const about = (
      action: `import.${string}`,
      personId: string,
      number: number,
      changes: Changes = {},
    ) => ({
      ...{ action, recordType: 'people.person' as const, recordId: personId, personId, changes },
      details: { import: batchId, row: number },
    });
    const isNew = new Set(newcomers.map(({ id }) => id));
    const isRecordedHere = new Set(relatives.map(({ row: { id } }) => id));
    await this.audit.recordChanges([
      ...newcomers.map(({ id, row: { number } }) =>
        about('import.person_added', id, number, { ...details.get(id), ...standing.get(id) }),
      ),
      ...members
        .filter(({ personId }) => !isNew.has(personId))
        .map(({ personId, row: { number } }) =>
          about('import.membership_added', personId, number, standing.get(personId)),
        ),
      ...relatives.map(({ id, row: { number } }) =>
        about('import.guardian_added', id, number, details.get(id)),
      ),
      // Whoever was there already, or has a row of their own, is somebody's guardian from now on.
      ...newcomers.flatMap(({ guardianId, guardianRow: { id, number } }) =>
        guardianId && !isRecordedHere.has(id)
          ? [about('import.guardian_named', guardianId, number)]
          : [],
      ),
    ]);
  }

  /** Lets the officer see why rows did not enter. */
  async #sendBack({ wrong, open }: CommitPlan): Promise<void> {
    const { connection } = this.database;
    for (const { row: sent, problems } of wrong) {
      await connection
        .update(row)
        .set({ state: 'error', problems: inOrder(problems) })
        .where(eq(row.id, sent.id));
    }
    await forChunks(open, (some) =>
      connection
        .update(row)
        .set({ state: 'duplicate' })
        .where(
          inArray(
            row.id,
            some.map(({ row: { id } }) => id),
          ),
        ),
    );
    await forChunks(
      open.flatMap(({ row: { id: rowId }, questions }) =>
        questions.map(({ about, other, reasons }) => {
          const [as, inRow] = other.split(' ') as ['person' | 'guardian', string?];
          return {
            ...{ id: randomUUID(), rowId, about, reasons, isSame: false },
            ...(inRow ? { otherRowId: inRow, otherAs: as } : { personId: other }),
          };
        }),
      ),
      (some) => connection.insert(possibleDuplicate).values(some),
    );
  }
}
