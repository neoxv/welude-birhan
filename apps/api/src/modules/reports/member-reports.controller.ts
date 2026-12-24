import { Body, Controller, Get, HttpStatus, Inject, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import {
  MemberList,
  MemberListQuery,
  MemberReport,
  MemberSummary,
  SchoolTotalsQuery,
} from '@wbssms/shared/reports';
import { Allow, AllowInSection, CurrentAccess } from '../../platform/access.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { MemberReports } from './member-reports.ts';

const InFuture = () => Refuses(HttpStatus.BAD_REQUEST, 'The day is in the future');

/** The reports with a search are POSTs, so that no name or phone is in an address. */
@ApiTags('Reports')
@Controller('reports')
export class MemberReportsController {
  constructor(@Inject(MemberReports) private readonly reports: MemberReports) {}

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
}
