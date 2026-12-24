import { Module } from '@nestjs/common';
import CardsModule from '../cards/index.ts';
import PeopleModule from '../people/index.ts';
import SettingsModule from '../settings/index.ts';
import { Attendees } from './attendees.ts';
import { CheckInController } from './check-in.controller.ts';
import { CheckIn } from './check-in.ts';
import { Programs } from './programs.ts';
import { ProgramsController } from './programs.controller.ts';
import { Records } from './records.ts';
import { Sessions } from './sessions.ts';
import { SessionsController } from './sessions.controller.ts';

@Module({
  imports: [CardsModule, PeopleModule, SettingsModule],
  controllers: [ProgramsController, SessionsController, CheckInController],
  providers: [Programs, Sessions, Records, Attendees, CheckIn],
})
export class AttendanceModule {}
