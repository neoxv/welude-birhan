import { setTimeout } from 'node:timers/promises';
import { Controller, HttpStatus, Inject, Module, Post } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { AuditTrail } from '../../src/modules/audit/index.ts';
import { Public } from '../../src/platform/access.ts';
import { Returns } from '../../src/platform/contract.ts';
import { Database } from '../../src/platform/database/database.ts';
import { auditEntries } from '../support/audit.ts';
import { startTestSystem, type TestSystem } from '../support/system.ts';

const Outcome = z.object({ late: z.string(), own: z.string().optional() });

/** Uses transactions the way modules do, and in the ways that they must not. */
@Controller('transactions')
class TransactionsController {
  private late = Promise.resolve('');
  private startLateWork = () => {};

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  @Public()
  @Post('refused-part')
  @Returns(z.object({}), HttpStatus.CREATED)
  refusedPart() {
    return this.changeWithFailingPart(() => Promise.reject(new Error('refused')));
  }

  @Public()
  @Post('database-error-in-part')
  @Returns(z.object({}), HttpStatus.CREATED)
  databaseErrorInPart() {
    return this.changeWithFailingPart(() => this.database.connection.execute(sql`SELECT 1 / 0`));
  }

  @Public()
  @Post('record-after-the-end')
  @Returns(Outcome, HttpStatus.CREATED)
  async recordAfterTheEnd() {
    await this.database.transaction(async () => {
      this.leaveBehind(() => this.record('late').then(() => 'recorded'));
      await this.record('in_time');
    });
    this.startLateWork();
    return { late: await this.late };
  }

  @Public()
  @Post('leave-a-query-behind')
  @Returns(z.object({}), HttpStatus.CREATED)
  async leaveQueryBehind() {
    const failing = this.database.transaction(async () => {
      this.leaveBehind(() => this.transactionId());
      throw new Error('one part fails while another still runs');
    });
    await failing.catch(() => {});
    return {};
  }

  @Public()
  @Post('leave-a-part-behind')
  @Returns(Outcome, HttpStatus.CREATED)
  async leavePartBehind() {
    const failing = this.database.transaction(async () => {
      const part = this.database.transaction(async () => {
        await setTimeout(50);
        return this.transactionId();
      });
      this.late = part.catch((error: Error) => error.message);
      await setTimeout(10);
      throw new Error('one part fails while another still runs');
    });
    await failing.catch(() => {});
    return { late: await this.late };
  }

  /** A second request, which is given the database connection that the first one gave back. */
  @Public()
  @Post('meet-the-query')
  @Returns(Outcome, HttpStatus.CREATED)
  meetTheQuery() {
    return this.database.transaction(async () => {
      const own = await this.transactionId();
      this.startLateWork();
      return { late: await this.late, own };
    });
  }

  @Public()
  @Post('work-beside-a-part')
  @Returns(z.object({}), HttpStatus.CREATED)
  async workBesidePart() {
    await this.database.transaction(async () => {
      let begun = () => {};
      const partHasBegun = new Promise<void>((resolve) => (begun = resolve));
      let finish = () => {};
      const besideIsDone = new Promise<void>((resolve) => (finish = resolve));
      const part = this.database.transaction(async () => {
        begun();
        await besideIsDone;
        throw new Error('the part fails');
      });
      const beside = partHasBegun.then(() => this.record('beside')).finally(finish);
      await Promise.all([part.catch(() => {}), beside]);
    });
    return {};
  }

  private async changeWithFailingPart(fail: () => Promise<unknown>) {
    await this.database.transaction(async () => {
      await this.record('before');
      const part = this.database.transaction(async () => {
        await this.record('part');
        await fail();
      });
      await part.catch(() => {});
      await this.record('after');
    });
    return {};
  }

  /** Work that belongs to the transaction but goes on only once that has ended. */
  private leaveBehind(work: () => Promise<string>) {
    const started = new Promise<void>((resolve) => (this.startLateWork = resolve));
    this.late = started.then(work).catch((error: Error) => error.message);
  }

  private record(what: string) {
    return this.audit.recordChange({
      action: `example.${what}`,
      recordType: 'example.change',
      recordId: what,
    });
  }

  private async transactionId() {
    const { rows } = await this.database.connection.execute<{ id: string }>(
      sql`SELECT pg_current_xact_id()::text AS id`,
    );
    return rows[0]!.id;
  }
}

@Module({ controllers: [TransactionsController] })
class TransactionsModule {}

let system: TestSystem;
let entriesBefore: number;
beforeAll(async () => {
  system = await startTestSystem({ modules: [TransactionsModule] });
});
beforeEach(async () => {
  entriesBefore = (await auditEntries(system)).length;
});
afterAll(() => system.stop());

const recorded = async () =>
  (await auditEntries(system)).slice(entriesBefore).map(({ action }) => action);

test.each(['refused-part', 'database-error-in-part'])(
  'a part that fails is undone as a whole, and the rest can still be saved: %s',
  async (route) => {
    const { status } = await system.client().post(`/api/transactions/${route}`);

    expect(status).toBe(201);
    expect(await recorded()).toEqual(['example.before', 'example.after']);
  },
);

test('a change recorded after its transaction has ended is refused', async () => {
  const { body } = await system.client().post('/api/transactions/record-after-the-end');

  expect(body.late).toContain('transaction has ended');
  expect(await recorded()).toEqual(['example.in_time']);
});

test('a query left behind by a failed request does not join the transaction of another', async () => {
  await system.client().post('/api/transactions/leave-a-query-behind');

  const { body } = await system.client().post('/api/transactions/meet-the-query');

  expect(body.late).not.toBe(body.own);
  expect(body.late).toContain('transaction has ended');
});

test('a part that is still running ends with the transaction around it', async () => {
  const { body } = await system.client().post('/api/transactions/leave-a-part-behind');

  expect(body.late).toContain('transaction has ended');
});

test('work beside an unfinished part fails, or it would be undone with that part', async () => {
  // Nest logs the error that this test causes on purpose.
  const errors = vi.spyOn(process.stderr, 'write').mockReturnValue(true);

  const { status } = await system.client().post('/api/transactions/work-beside-a-part');
  errors.mockRestore();

  expect(status).toBe(500);
  expect(await recorded()).toEqual([]);
});
