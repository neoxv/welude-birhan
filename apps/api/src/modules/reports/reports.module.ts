import { Module } from '@nestjs/common';
import AttendanceModule from '../attendance/index.ts';
import PeopleModule from '../people/index.ts';
import SettingsModule from '../settings/index.ts';
import { AttendanceFiles } from './attendance-files.ts';
import { AttendanceReportsController } from './attendance-reports.controller.ts';
import { AttendanceReports } from './attendance-reports.ts';
import { MemberFiles } from './member-files.ts';
import { MemberReportsController } from './member-reports.controller.ts';
import { MemberReports } from './member-reports.ts';
import { ReportFiles } from './report-files.ts';
import { FileTurns } from './turns.ts';

@Module({
  imports: [AttendanceModule, PeopleModule, SettingsModule],
  controllers: [MemberReportsController, AttendanceReportsController],
  providers: [
    MemberReports,
    MemberFiles,
    AttendanceReports,
    AttendanceFiles,
    ReportFiles,
    FileTurns,
  ],
  exports: [ReportFiles],
})
export class ReportsModule {}
