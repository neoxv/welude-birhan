import { Module } from '@nestjs/common';
import CardsModule from '../cards/index.ts';
import PeopleModule from '../people/index.ts';
import SettingsModule from '../settings/index.ts';
import { ComingOfAge } from './coming-of-age.ts';
import { FollowUpController } from './follow-up.controller.ts';
import { FollowUp } from './follow-up.ts';
import { MemberNumbers } from './member-numbers.ts';
import { MembershipController } from './membership.controller.ts';
import { Memberships } from './memberships.ts';
import { Periods } from './periods.ts';

@Module({
  imports: [CardsModule, PeopleModule, SettingsModule],
  controllers: [MembershipController, FollowUpController],
  providers: [Memberships, MemberNumbers, Periods, ComingOfAge, FollowUp],
  exports: [Memberships],
})
export class MembershipModule {}
