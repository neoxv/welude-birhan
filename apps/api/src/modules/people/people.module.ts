import { Module } from '@nestjs/common';
import SettingsModule from '../settings/index.ts';
import { FamilyController } from './family.controller.ts';
import { Family } from './family.ts';
import { PeopleController } from './people.controller.ts';
import { People } from './people.ts';
import { RegistrationController } from './registration.controller.ts';
import { Registration } from './registration.ts';
import { SectionMoves } from './section-moves.ts';
import { SectionPeriods } from './section-periods.ts';
import { Standings } from './standings.ts';

@Module({
  imports: [SettingsModule],
  controllers: [PeopleController, RegistrationController, FamilyController],
  providers: [People, Standings, Registration, SectionPeriods, SectionMoves, Family],
  exports: [People, Standings, Registration, SectionMoves],
})
export class PeopleModule {}
