import { Module } from '@nestjs/common';
import CardsModule from '../cards/index.ts';
import IdentityModule from '../identity/index.ts';
import PeopleModule from '../people/index.ts';
import SettingsModule from '../settings/index.ts';
import { ComingOfAge } from './coming-of-age.ts';
import { FollowUpController } from './follow-up.controller.ts';
import { FollowUp } from './follow-up.ts';
import { CorrectionsController } from './corrections.controller.ts';
import { Corrections } from './corrections.ts';
import { DecisionsController } from './decisions.controller.ts';
import { DeparturesController } from './departures.controller.ts';
import { Decisions } from './decisions.ts';
import { LearnerDepartures } from './learner-departures.ts';
import { MemberNumbers } from './member-numbers.ts';
import { MembershipController } from './membership.controller.ts';
import { MembersOnPaper } from './members-on-paper.ts';
import { MembershipMerge } from './membership-merge.ts';
import { Memberships } from './memberships.ts';
import { OldDates } from './old-dates.ts';
import { Periods } from './periods.ts';
import { Plans } from './plans.ts';
import { TimelineController } from './timeline.controller.ts';
import { Timelines } from './timelines.ts';

@Module({
  imports: [CardsModule, IdentityModule, PeopleModule, SettingsModule],
  controllers: [
    MembershipController,
    DecisionsController,
    DeparturesController,
    CorrectionsController,
    TimelineController,
    FollowUpController,
  ],
  providers: [
    Memberships,
    MembersOnPaper,
    MemberNumbers,
    Periods,
    Plans,
    Decisions,
    LearnerDepartures,
    Corrections,
    Timelines,
    ComingOfAge,
    FollowUp,
    OldDates,
    MembershipMerge,
  ],
  exports: [Memberships, MembersOnPaper, MembershipMerge],
})
export class MembershipModule {}
