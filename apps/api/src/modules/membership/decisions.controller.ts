import { Body, Controller, Get, HttpStatus, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import { DecisionsQuery, NewDecision, PossibleDecisions } from '@wbssms/shared/decisions';
import { z } from 'zod';
import { AllowInSection, CurrentAccess, CurrentUser, type User } from '../../platform/access.ts';
import { Refuses, Returns, ReturnsNothing } from '../../platform/contract.ts';
import { Decisions } from './decisions.ts';

const PersonPath = z.object({ id: z.uuid() });

@ApiTags('Decisions')
@Controller('people/:id/decisions')
export class DecisionsController {
  constructor(@Inject(Decisions) private readonly decisions: Decisions) {}

  /** Lists what the user can decide about someone with effect from a day. */
  @AllowInSection('decisions.record')
  @Get()
  @Returns(PossibleDecisions)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  possible(
    @Param({ schema: PersonPath }) { id }: z.infer<typeof PersonPath>,
    @Query({ schema: DecisionsQuery }) { on }: DecisionsQuery,
    @CurrentAccess() access: Access,
    @CurrentUser() user: User,
  ): Promise<PossibleDecisions> {
    return this.decisions.possible(id, on, access, user);
  }

  /**
   * Records a new Status, Category or Section that the school decided on. Nobody records anything
   * about themselves.
   */
  @AllowInSection('decisions.record')
  @Post()
  @ReturnsNothing()
  @Refuses(HttpStatus.BAD_REQUEST, 'A date or reference is missing or impossible')
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  @Refuses(HttpStatus.CONFLICT, 'This cannot follow what is on record')
  record(
    @Param({ schema: PersonPath }) { id }: z.infer<typeof PersonPath>,
    @Body({ schema: NewDecision }) decision: NewDecision,
    @CurrentAccess() access: Access,
    @CurrentUser() user: User,
  ): Promise<void> {
    return this.decisions.record(id, decision, access, user);
  }
}
