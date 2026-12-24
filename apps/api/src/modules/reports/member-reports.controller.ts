import { Body, Controller, Get, HttpStatus, Inject, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import {
  MemberList,
  MemberListFile,
  MemberListQuery,
  MemberReport,
  MemberSummary,
  MemberSummaryFile,
  SchoolTotalsFile,
  SchoolTotalsQuery,
} from '@wbssms/shared/reports';
import {
  Allow,
  AllowInSection,
  CurrentAccess,
  CurrentUser,
  type User,
} from '../../platform/access.ts';
import { CSV, Refuses, Returns, ReturnsFile, XLSX } from '../../platform/contract.ts';
import { MemberFiles } from './member-files.ts';
import { MemberReports } from './member-reports.ts';

const InFuture = () => Refuses(HttpStatus.BAD_REQUEST, 'The day is in the future');
const TooMany = () =>
  Refuses(HttpStatus.TOO_MANY_REQUESTS, 'The user already has as many files on the way as allowed');

/** The reports with a search are POSTs, so that no name or phone is in an address. */
@ApiTags('Reports')
@Controller('reports')
export class MemberReportsController {
  constructor(
    @Inject(MemberReports) private readonly reports: MemberReports,
    @Inject(MemberFiles) private readonly files: MemberFiles,
  ) {}

  /** Lists the Learners and Members of a day whom a search finds, with basic details only. */
  @AllowInSection('reports.view')
  @Post('members/list')
  @Returns(MemberList)
  @InFuture()
  list(@Body({ schema: MemberListQuery }) asked: MemberListQuery, @CurrentAccess() access: Access) {
    return this.reports.list(asked, access);
  }

  /** Counts the same people by Category, Status, Section and gender. */
  @AllowInSection('reports.view')
  @Post('members/summary')
  @Returns(MemberSummary)
  @InFuture()
  summary(@Body({ schema: MemberReport }) asked: MemberReport, @CurrentAccess() access: Access) {
    return this.reports.summary(asked, access);
  }

  /** Counts everyone in the school, for those who may not see names too. It takes no filters. */
  @Allow('reports.view_totals')
  @Get('school/totals')
  @Returns(MemberSummary)
  @InFuture()
  schoolTotals(@Query({ schema: SchoolTotalsQuery }) asked: SchoolTotalsQuery) {
    return this.reports.schoolTotals(asked);
  }

  /** Saves the list as a file, with personal details if asked. It is logged, as are all files. */
  @AllowInSection('reports.view')
  @Post('members/list/file')
  @ReturnsFile(XLSX, 'application/pdf', CSV)
  @InFuture()
  @TooMany()
  saveList(
    @Body({ schema: MemberListFile }) asked: MemberListFile,
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
  ) {
    return this.files.list(asked, user, access);
  }

  /** Saves the summary as a file. */
  @AllowInSection('reports.view')
  @Post('members/summary/file')
  @ReturnsFile(XLSX, 'application/pdf')
  @InFuture()
  @TooMany()
  saveSummary(
    @Body({ schema: MemberSummaryFile }) asked: MemberSummaryFile,
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
  ) {
    return this.files.summary(asked, user, access);
  }

  /** Saves the totals of the school as a file. */
  @Allow('reports.view_totals')
  @Post('school/totals/file')
  @ReturnsFile(XLSX, 'application/pdf')
  @InFuture()
  @TooMany()
  saveSchoolTotals(
    @Body({ schema: SchoolTotalsFile }) asked: SchoolTotalsFile,
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
  ) {
    return this.files.schoolTotals(asked, user, access);
  }
}
