import { Controller, Get, HttpStatus, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import {
  AgesUnlikeCategory,
  BirthDatesToReview,
  ChildrenWithoutGuardian,
  FollowUpQuery,
  OldDatesToCheck,
  PeopleOutsideSection,
  PeopleTurned18,
  ProbationsEnding,
} from '@wbssms/shared/follow-up';
import { z } from 'zod';
import { AllowInSection, CurrentAccess, CurrentUser, type User } from '../../platform/access.ts';
import { Refuses, Returns, ReturnsNothing } from '../../platform/contract.ts';
import { ComingOfAge } from './coming-of-age.ts';
import { FollowUp } from './follow-up.ts';
import { OldDates } from './old-dates.ts';

const PersonPath = z.object({ id: z.uuid() });
const FormPath = z.object({ id: z.uuid() });

@ApiTags('Follow-up')
@Controller()
export class FollowUpController {
  constructor(
    @Inject(FollowUp) private readonly followUp: FollowUp,
    @Inject(OldDates) private readonly oldDates: OldDates,
    @Inject(ComingOfAge) private readonly comingOfAge: ComingOfAge,
  ) {}

  /** Lists Members who turned 18 and still owe a Permanent Form. */
  @AllowInSection('follow_up.turned_18')
  @Get('follow-up/turned-18')
  @Returns(PeopleTurned18)
  turned18(
    @CurrentAccess() access: Access,
    @Query({ schema: FollowUpQuery }) { page }: FollowUpQuery,
  ) {
    return this.followUp.turned18(access, page);
  }

  /** Lists Children who may be 18, which their approximate birth date leaves open. */
  @AllowInSection('follow_up.turned_18')
  @Get('follow-up/birth-dates')
  @Returns(BirthDatesToReview)
  birthDates(
    @CurrentAccess() access: Access,
    @Query({ schema: FollowUpQuery }) { page }: FollowUpQuery,
  ) {
    return this.followUp.birthDates(access, page);
  }

  /** Lists Members who are too young for their Category. */
  @AllowInSection('follow_up.ages')
  @Get('follow-up/ages')
  @Returns(AgesUnlikeCategory)
  ages(@CurrentAccess() access: Access, @Query({ schema: FollowUpQuery }) { page }: FollowUpQuery) {
    return this.followUp.ages(access, page);
  }

  /** Lists Learners and Members under 18 whose primary guardian has died. */
  @AllowInSection('follow_up.guardians')
  @Get('follow-up/guardians')
  @Returns(ChildrenWithoutGuardian)
  guardians(
    @CurrentAccess() access: Access,
    @Query({ schema: FollowUpQuery }) { page }: FollowUpQuery,
  ) {
    return this.followUp.guardians(access, page);
  }

  /** Lists Members whose Probation ends within 14 days or should have ended. */
  @AllowInSection('follow_up.probations')
  @Get('follow-up/probations')
  @Returns(ProbationsEnding)
  probations(
    @CurrentAccess() access: Access,
    @Query({ schema: FollowUpQuery }) { page }: FollowUpQuery,
  ) {
    return this.followUp.probations(access, page);
  }

  /** Lists people whose age is outside their Section, with the Section that fits. */
  @AllowInSection('follow_up.sections')
  @Get('follow-up/sections')
  @Returns(PeopleOutsideSection)
  sections(
    @CurrentAccess() access: Access,
    @Query({ schema: FollowUpQuery }) { page }: FollowUpQuery,
  ) {
    return this.followUp.outsideSection(access, page);
  }

  /** Lists Members with a Form of an earlier year, which an officer recorded by hand or imported. */
  @AllowInSection('follow_up.old_dates')
  @Get('follow-up/old-dates')
  @Returns(OldDatesToCheck)
  datesToCheck(
    @CurrentAccess() access: Access,
    @Query({ schema: FollowUpQuery }) { page }: FollowUpQuery,
    @CurrentUser() user: User,
  ) {
    return this.oldDates.toCheck(access, page, user);
  }

  /** Records that the date of a Form is that on the paper. */
  @AllowInSection('follow_up.old_dates')
  @Post('follow-up/old-dates/:id/check')
  @ReturnsNothing()
  @Refuses(HttpStatus.CONFLICT, 'The date was checked or corrected already')
  async checkDate(
    @Param({ schema: FormPath }) { id }: z.infer<typeof FormPath>,
    @CurrentAccess() access: Access,
    @CurrentUser() user: User,
  ): Promise<void> {
    await this.oldDates.check(id, access, user);
  }

  /** Makes a Child with an approximate birth date a Candidate, once they are certainly 18. */
  @AllowInSection('people.register')
  @Post('people/:id/coming-of-age')
  @ReturnsNothing()
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  @Refuses(HttpStatus.CONFLICT, 'The person is not a Child, or may be under 18')
  async confirm(
    @Param({ schema: PersonPath }) { id }: z.infer<typeof PersonPath>,
    @CurrentAccess() access: Access,
  ): Promise<void> {
    await this.comingOfAge.confirm(id, access);
  }
}
