import { Controller, Inject, Module, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import AttendanceModule, { AttendanceMerge } from '../../src/modules/attendance/index.ts';
import { AnyUser } from '../../src/platform/access.ts';
import { ReturnsNothing } from '../../src/platform/contract.ts';
import { Database } from '../../src/platform/database/database.ts';

const Pair = z.object({ from: z.uuid(), to: z.uuid() });

/** Moves the attendance of one person to another, the way that merging two records does. */
@AnyUser()
@Controller('example-merge')
class ExampleMergeController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AttendanceMerge) private readonly attendance: AttendanceMerge,
  ) {}

  @Post(':from/into/:to')
  @ReturnsNothing()
  merge(@Param({ schema: Pair }) { from, to }: z.infer<typeof Pair>) {
    return this.database.transaction(() => this.attendance.moveAll(from, to));
  }
}

@Module({ imports: [AttendanceModule], controllers: [ExampleMergeController] })
export class ExampleMergeModule {}
