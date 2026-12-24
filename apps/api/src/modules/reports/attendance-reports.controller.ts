import { Body, Controller, Get, HttpStatus, Inject, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import {
  AttendanceReport,
  AttendanceSummary,
  AttendanceSummaryFile,
  PeopleAttendanceFile,
  PeopleAttendanceList,
  PeopleAttendanceQuery,
  ReportedPrograms,
  SchoolAttendance,
  SchoolAttendanceFile,
  SchoolAttendanceQuery,
  SessionAttendanceFile,
  SessionAttendanceList,
  SessionAttendanceQuery,
} from '@wbssms/shared/attendance-reports';
import {
  Allow,
  AllowInSection,
  CurrentAccess,
  CurrentUser,
  type User,
} from '../../platform/access.ts';
import { CSV, Refuses, Returns, ReturnsFile, XLSX } from '../../platform/contract.ts';
import { AttendanceFigures } from '../attendance/index.ts';
import { AttendanceFiles } from './attendance-files.ts';
import { AttendanceReports } from './attendance-reports.ts';
import { RefusesTooMany } from './report-files.ts';

const OfPeriod = () =>
  Refuses(HttpStatus.BAD_REQUEST, 'The period ends in the future or before it begins');

/** Who came to the Sessions of a period. */
@ApiTags('Reports')
@Controller('reports')
export class AttendanceReportsController {
  constructor(
    @Inject(AttendanceReports) private readonly reports: AttendanceReports,
    @Inject(AttendanceFiles) private readonly files: AttendanceFiles,
    @Inject(AttendanceFigures) private readonly figures: AttendanceFigures,
  ) {}

  /** Lists the Programs that these reports can be limited to. */
  @AllowInSection('reports.view')
  @Get('attendance/programs')
  @Returns(ReportedPrograms)
  async programs(@CurrentAccess() access: Access) {
    return { items: await this.figures.programs(access) };
  }

  /** Counts attendance by Section and by Program. */
  @AllowInSection('reports.view')
  @Post('attendance/summary')
  @Returns(AttendanceSummary)
  @OfPeriod()
  summary(
    @Body({ schema: AttendanceReport }) asked: AttendanceReport,
    @CurrentAccess() access: Access,
  ) {
    return this.reports.summary(asked, access);
  }

  /** Counts the same by Session. */
  @AllowInSection('reports.view')
  @Post('attendance/sessions')
  @Returns(SessionAttendanceList)
  @OfPeriod()
  sessions(
    @Body({ schema: SessionAttendanceQuery }) asked: SessionAttendanceQuery,
    @CurrentAccess() access: Access,
  ) {
    return this.reports.sessions(asked, access);
  }

  /** Counts the same by person. */
  @AllowInSection('reports.view')
  @Post('attendance/people')
  @Returns(PeopleAttendanceList)
  @OfPeriod()
  people(
    @Body({ schema: PeopleAttendanceQuery }) asked: PeopleAttendanceQuery,
    @CurrentAccess() access: Access,
  ) {
    return this.reports.list(asked, access);
  }

  /** Counts the whole school by month, for those who may not see names too. */
  @Allow('reports.view_totals')
  @Get('school/attendance')
  @Returns(SchoolAttendance)
  school(@Query({ schema: SchoolAttendanceQuery }) asked: SchoolAttendanceQuery) {
    return this.reports.school(asked);
  }

  /** Saves the summary as a file. It is logged, as are all files. */
  @AllowInSection('reports.view')
  @Post('attendance/summary/file')
  @ReturnsFile(XLSX, 'application/pdf')
  @OfPeriod()
  @RefusesTooMany()
  saveSummary(
    @Body({ schema: AttendanceSummaryFile }) asked: AttendanceSummaryFile,
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
  ) {
    return this.files.summary(asked, user, access);
  }

  /** Saves the Sessions as a file. */
  @AllowInSection('reports.view')
  @Post('attendance/sessions/file')
  @ReturnsFile(XLSX, 'application/pdf', CSV)
  @OfPeriod()
  @RefusesTooMany()
  saveSessions(
    @Body({ schema: SessionAttendanceFile }) asked: SessionAttendanceFile,
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
  ) {
    return this.files.sessions(asked, user, access);
  }

  /** Saves the people as a file. */
  @AllowInSection('reports.view')
  @Post('attendance/people/file')
  @ReturnsFile(XLSX, 'application/pdf', CSV)
  @OfPeriod()
  @RefusesTooMany()
  savePeople(
    @Body({ schema: PeopleAttendanceFile }) asked: PeopleAttendanceFile,
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
  ) {
    return this.files.people(asked, user, access);
  }

  /** Saves the months of the school as a file. */
  @Allow('reports.view_totals')
  @Post('school/attendance/file')
  @ReturnsFile(XLSX, 'application/pdf')
  @RefusesTooMany()
  saveSchool(
    @Body({ schema: SchoolAttendanceFile }) asked: SchoolAttendanceFile,
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
  ) {
    return this.files.school(asked, user, access);
  }
}
