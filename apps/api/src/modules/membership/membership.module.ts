import { Module } from '@nestjs/common';
import CardsModule from '../cards/index.ts';
import PeopleModule from '../people/index.ts';
import SettingsModule from '../settings/index.ts';
import { ComingOfAge } from './coming-of-age.ts';
import { MemberNumbers } from './member-numbers.ts';
import { MembershipController } from './membership.controller.ts';
import { Memberships } from './memberships.ts';
import { Periods } from './periods.ts';

@Module({
  imports: [CardsModule, PeopleModule, SettingsModule],
  controllers: [MembershipController],
  providers: [Memberships, MemberNumbers, Periods, ComingOfAge],
  exports: [Memberships],
})
export class MembershipModule {}
