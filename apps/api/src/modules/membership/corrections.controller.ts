import { Body, Controller, Get, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import { MembershipCorrection, PossibleCorrections } from '@wbssms/shared/membership-corrections';
import { z } from 'zod';
import { AllowInSection, CurrentAccess, CurrentUser, type User } from '../../platform/access.ts';
import { Refuses, Returns, ReturnsNothing } from '../../platform/contract.ts';
import { Corrections } from './corrections.ts';

const PersonPath = z.object({ id: z.uuid() });

@ApiTags('Membership')
@Controller('people/:id/membership/corrections')
export class CorrectionsController {
  constructor(@Inject(Corrections) private readonly corrections: Corrections) {}

  /** Lists what the user can correct about someone's Membership. */
  @AllowInSection('memberships.correct')
  @Get()
  @Returns(PossibleCorrections)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  possible(
    @Param({ schema: PersonPath }) { id }: z.infer<typeof PersonPath>,
    @CurrentAccess() access: Access,
    @CurrentUser() user: User,
  ): Promise<PossibleCorrections> {
    return this.corrections.possible(id, access, user);
  }

  /**
   * Puts right what was copied wrongly from the papers, with everything that follows from it. The
   * Member Number stays, and what was on record is kept. Nobody corrects anything about themselves.
   */
  @AllowInSection('memberships.correct')
  @Post()
  @ReturnsNothing()
  @Refuses(HttpStatus.BAD_REQUEST, 'A day or a part of the Form is missing or impossible')
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  @Refuses(HttpStatus.CONFLICT, 'This cannot be, with what else is on record')
  record(
    @Param({ schema: PersonPath }) { id }: z.infer<typeof PersonPath>,
    @Body({ schema: MembershipCorrection }) correction: MembershipCorrection,
    @CurrentAccess() access: Access,
    @CurrentUser() user: User,
  ): Promise<void> {
    return this.corrections.record(id, correction, access, user);
  }
}
