import { Body, Controller, HttpCode, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import { DepartureMistake, NewDeparture, Return } from '@wbssms/shared/departures';
import { z } from 'zod';
import { AllowInSection, CurrentAccess, CurrentUser, type User } from '../../platform/access.ts';
import { Refuses } from '../../platform/contract.ts';
import { LearnerDepartures } from './learner-departures.ts';

const PersonPath = z.object({ id: z.uuid() });
type PersonPath = z.infer<typeof PersonPath>;

/** Learners who leave the school or die. For Members, that is a decision about their Status. */
@ApiTags('Membership')
@AllowInSection('departures.record')
@Controller('people/:id/departures')
export class DeparturesController {
  constructor(@Inject(LearnerDepartures) private readonly departures: LearnerDepartures) {}

  /** Records that a Learner has left or died. From that day on they are a former Learner. */
  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Refuses(HttpStatus.BAD_REQUEST, 'It cannot have been on that day')
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  @Refuses(HttpStatus.CONFLICT, 'The person is no Learner, or has left already')
  record(
    @Param({ schema: PersonPath }) { id }: PersonPath,
    @Body({ schema: NewDeparture }) said: NewDeparture,
    @CurrentAccess() access: Access,
    @CurrentUser() user: User,
  ): Promise<void> {
    return this.departures.record(id, said, { access, user });
  }

  /** Records that a Learner who had left is here again. */
  @Post('return')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Refuses(HttpStatus.BAD_REQUEST, 'It cannot have been on that day')
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  @Refuses(HttpStatus.CONFLICT, 'The person has not left, or has died')
  comeBack(
    @Param({ schema: PersonPath }) { id }: PersonPath,
    @Body({ schema: Return }) said: Return,
    @CurrentAccess() access: Access,
    @CurrentUser() user: User,
  ): Promise<void> {
    return this.departures.comeBack(id, said, { access, user });
  }

  /** Records that the last departure was a mistake. It stays in the history and counts on no day. */
  @Post('taking-back')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  @Refuses(HttpStatus.CONFLICT, 'The person has not left')
  takeBack(
    @Param({ schema: PersonPath }) { id }: PersonPath,
    @Body({ schema: DepartureMistake }) { reason }: DepartureMistake,
    @CurrentAccess() access: Access,
    @CurrentUser() user: User,
  ): Promise<void> {
    return this.departures.takeBack(id, reason, { access, user });
  }
}
