import { Module } from '@nestjs/common';
import CardsModule from '../cards/index.ts';
import IdentityModule from '../identity/index.ts';
import PeopleModule from '../people/index.ts';
import SettingsModule from '../settings/index.ts';
import { Admission } from './admission.ts';
import { AttendanceFigures } from './attendance-figures.ts';
import { Attendees } from './attendees.ts';
import { CheckInController } from './check-in.controller.ts';
import { CheckIn } from './check-in.ts';
import { ClosingController } from './closing.controller.ts';
import { Closing } from './closing.ts';
import { Corrections } from './corrections.ts';
import { HistoryController } from './history.controller.ts';
import { LaterEntryController } from './later-entry.controller.ts';
import { LaterEntry } from './later-entry.ts';
import { AttendanceMerge } from './merge.ts';
import { Programs } from './programs.ts';
import { ProgramsController } from './programs.controller.ts';
import { Records } from './records.ts';
import { Sessions } from './sessions.ts';
import { SchoolMonths } from './school-months.ts';
import { SessionsController } from './sessions.controller.ts';

@Module({
  imports: [CardsModule, IdentityModule, PeopleModule, SettingsModule],
  controllers: [
    ProgramsController,
    SessionsController,
    CheckInController,
    ClosingController,
    LaterEntryController,
    HistoryController,
  ],
  providers: [
    Programs,
    Sessions,
    Records,
    Attendees,
    Admission,
    CheckIn,
    Closing,
    LaterEntry,
    Corrections,
    AttendanceMerge,
    AttendanceFigures,
    SchoolMonths,
  ],
  exports: [AttendanceMerge, AttendanceFigures, SchoolMonths],
})
export class AttendanceModule {}
