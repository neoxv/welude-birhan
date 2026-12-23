import { Module } from '@nestjs/common';
import SettingsModule from '../settings/index.ts';
import { EditingController } from './editing.controller.ts';
import { Editing } from './editing.ts';
import { FamilyController } from './family.controller.ts';
import { Family } from './family.ts';
import { PeopleController } from './people.controller.ts';
import { People } from './people.ts';
import { PersonalViews } from './personal-views.ts';
import { RegistrationController } from './registration.controller.ts';
import { Registration } from './registration.ts';
import { SectionPeriods } from './section-periods.ts';
import { SpiritualDetailsController } from './spiritual-details.controller.ts';
import { SpiritualDetails } from './spiritual-details.ts';

@Module({
  imports: [SettingsModule],
  controllers: [
    PeopleController,
    RegistrationController,
    FamilyController,
    EditingController,
    SpiritualDetailsController,
  ],
  providers: [
    People,
    Registration,
    SectionPeriods,
    Family,
    PersonalViews,
    Editing,
    SpiritualDetails,
  ],
  exports: [People, Registration],
})
export class PeopleModule {}
