import { Module } from '@nestjs/common';
import PeopleModule from '../people/index.ts';
import SettingsModule from '../settings/index.ts';
import { MemberFiles } from './member-files.ts';
import { MemberReportsController } from './member-reports.controller.ts';
import { MemberReports } from './member-reports.ts';
import { ReportFiles } from './report-files.ts';
import { Turns } from './turns.ts';

@Module({
  imports: [PeopleModule, SettingsModule],
  controllers: [MemberReportsController],
  providers: [MemberReports, MemberFiles, ReportFiles, Turns],
  exports: [ReportFiles],
})
export class ReportsModule {}
