import { Module } from '@nestjs/common';
import SettingsModule from '../settings/index.ts';
import { DuplicatesController } from './duplicates.controller.ts';
import { Duplicates } from './duplicates.ts';
import { FamilyController } from './family.controller.ts';
import { Family } from './family.ts';
import { Newcomers } from './newcomers.ts';
import { PeopleController } from './people.controller.ts';
import { PeopleByAge } from './people-by-age.ts';
import { People } from './people.ts';
import { RegistrationController } from './registration.controller.ts';
import { Registration } from './registration.ts';
import { SectionMoves } from './section-moves.ts';
import { SectionPeriods } from './section-periods.ts';
import { Standings } from './standings.ts';

@Module({
  imports: [SettingsModule],
  controllers: [PeopleController, RegistrationController, FamilyController, DuplicatesController],
  providers: [
    People,
    PeopleByAge,
    Standings,
    Newcomers,
    Registration,
    SectionPeriods,
    SectionMoves,
    Family,
    Duplicates,
  ],
  exports: [People, PeopleByAge, Standings, Newcomers, Registration, SectionMoves, Duplicates],
})
export class PeopleModule {}
