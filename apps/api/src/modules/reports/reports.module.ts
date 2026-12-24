import { Module } from '@nestjs/common';
import PeopleModule from '../people/index.ts';
import SettingsModule from '../settings/index.ts';
import { MemberReportsController } from './member-reports.controller.ts';
import { MemberReports } from './member-reports.ts';

@Module({
  imports: [PeopleModule, SettingsModule],
  controllers: [MemberReportsController],
  providers: [MemberReports],
})
export class ReportsModule {}
