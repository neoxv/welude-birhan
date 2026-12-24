import { Module } from '@nestjs/common';
import SettingsModule from '../settings/index.ts';
import { Departures } from './departures.ts';
import { DuplicatesController } from './duplicates.controller.ts';
import { Duplicates } from './duplicates.ts';
import { EditingController } from './editing.controller.ts';
import { Editing } from './editing.ts';
import { FamilyController } from './family.controller.ts';
import { Family } from './family.ts';
import { MassRegistration } from './mass-registration.ts';
import { NewcomerChecks } from './newcomer-checks.ts';
import { NameSearch } from './name-search.ts';
import { Newcomers } from './newcomers.ts';
import { PeopleController } from './people.controller.ts';
import { PeopleByAge } from './people-by-age.ts';
import { PeopleFinder } from './people-finder.ts';
import { PeopleMerge } from './people-merge.ts';
import { People } from './people.ts';
import { PersonalViews } from './personal-views.ts';
import { RegistrationController } from './registration.controller.ts';
import { Registration } from './registration.ts';
import { SectionMoves } from './section-moves.ts';
import { SectionPeriods } from './section-periods.ts';
import { SpiritualDetailsController } from './spiritual-details.controller.ts';
import { SpiritualDetails } from './spiritual-details.ts';
import { Standings } from './standings.ts';

@Module({
  imports: [SettingsModule],
  controllers: [
    PeopleController,
    RegistrationController,
    FamilyController,
    DuplicatesController,
    EditingController,
    SpiritualDetailsController,
  ],
  providers: [
    People,
    PeopleByAge,
    Standings,
    Newcomers,
    NewcomerChecks,
    Registration,
    MassRegistration,
    SectionPeriods,
    SectionMoves,
    Departures,
    Family,
    Duplicates,
    NameSearch,
    PeopleFinder,
    PersonalViews,
    Editing,
    SpiritualDetails,
    PeopleMerge,
  ],
  exports: [
    People,
    PeopleByAge,
    PeopleFinder,
    PersonalViews,
    Standings,
    Newcomers,
    NewcomerChecks,
    Registration,
    MassRegistration,
    SectionMoves,
    Departures,
    Duplicates,
    PeopleMerge,
  ],
})
export class PeopleModule {}
