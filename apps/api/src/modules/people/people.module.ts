import { Module } from '@nestjs/common';
import SettingsModule from '../settings/index.ts';
import { PeopleController } from './people.controller.ts';
import { People } from './people.ts';
import { RegistrationController } from './registration.controller.ts';
import { Registration } from './registration.ts';
import { SectionPeriods } from './section-periods.ts';

@Module({
  imports: [SettingsModule],
  controllers: [PeopleController, RegistrationController],
  providers: [People, Registration, SectionPeriods],
  exports: [People, Registration],
})
export class PeopleModule {}
