import { Module } from '@nestjs/common';
import AttendanceModule from '../attendance/index.ts';
import CardsModule from '../cards/index.ts';
import IdentityModule from '../identity/index.ts';
import ImportModule from '../import/index.ts';
import MembershipModule from '../membership/index.ts';
import PeopleModule from '../people/index.ts';
import { MergesController } from './merges.controller.ts';
import { HrHeadAnswers } from './hr-head-answers.ts';
import { HrHeadRequests } from './hr-head-requests.ts';
import { Merges } from './merges.ts';

@Module({
  imports: [
    AttendanceModule,
    CardsModule,
    IdentityModule,
    ImportModule,
    MembershipModule,
    PeopleModule,
  ],
  controllers: [MergesController],
  providers: [HrHeadAnswers, HrHeadRequests, Merges],
})
export class MergingModule {}
