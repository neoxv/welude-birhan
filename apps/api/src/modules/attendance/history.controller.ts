import { Controller, Get, HttpStatus, Inject, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import { AttendanceHistory, AttendanceHistoryQuery } from '@wbssms/shared/attendance-reports';
import { z } from 'zod';
import { AllowInSection, CurrentAccess } from '../../platform/access.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { People } from '../people/index.ts';
import { AttendanceFigures } from './attendance-figures.ts';

const PersonPath = z.object({ id: z.uuid() });
type PersonPath = z.infer<typeof PersonPath>;

/** The attendance of one person, for their profile. */
@ApiTags('Attendance')
@Controller('attendance/people')
export class HistoryController {
  constructor(
    @Inject(People) private readonly people: People,
    @Inject(AttendanceFigures) private readonly figures: AttendanceFigures,
  ) {}

  /** Lists the closed Sessions at which something is recorded about a person, and counts them. */
  @AllowInSection('reports.view')
  @Get(':id')
  @Returns(AttendanceHistory)
  @Refuses(HttpStatus.BAD_REQUEST, 'The period ends in the future or before it begins')
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  async history(
    @CurrentAccess() access: Access,
    @Param({ schema: PersonPath }) { id }: PersonPath,
    @Query({ schema: AttendanceHistoryQuery }) asked: AttendanceHistoryQuery,
  ) {
    await this.people.requireFor(access, 'reports.view', id);
    return this.figures.ofPerson(id, asked, access);
  }
}
