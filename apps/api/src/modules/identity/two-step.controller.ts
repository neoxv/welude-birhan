import { Body, Controller, Delete, Get, HttpStatus, Inject, Post, Put, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  PasswordConfirmation,
  RecoveryCodes,
  TwoStepConfirmation,
  TwoStepSetup,
  TwoStepState,
} from '@wbssms/shared/identity';
import type { Request } from 'express';
import { AnyUser, CurrentUser, type User } from '../../platform/access.ts';
import { Refuses, Returns, ReturnsNothing } from '../../platform/contract.ts';
import { Accounts } from './accounts.ts';
import { sessionTokenOf } from './session-cookie.ts';
import { TwoStep } from './two-step.ts';

/** The signed-in user's own two-step sign-in. */
@ApiTags('Identity')
@AnyUser({ beforeTwoStep: true })
@Controller('two-step')
export class TwoStepController {
  constructor(
    @Inject(TwoStep) private readonly twoStep: TwoStep,
    @Inject(Accounts) private readonly accounts: Accounts,
  ) {}

  /** Tells whether two-step sign-in is on. */
  @Get()
  @Returns(TwoStepState)
  @Refuses(HttpStatus.UNAUTHORIZED, 'Nobody is signed in')
  state(@CurrentUser() user: User) {
    return this.twoStep.state(user);
  }

  /** Makes a new secret for an authenticator app. It takes effect once it is confirmed. */
  @Post('setup')
  @Returns(TwoStepSetup)
  @Refuses(HttpStatus.UNAUTHORIZED, 'Nobody is signed in')
  begin(@CurrentUser() user: User) {
    return this.twoStep.begin(user);
  }

  /**
   * Turns it on, or moves it to another app, with a code from that app. The answer has new recovery
   * codes, which are never shown again. The user's other sessions end.
   */
  @Put()
  @Returns(RecoveryCodes)
  @Refuses(HttpStatus.BAD_REQUEST, 'The code or the password is wrong')
  @Refuses(HttpStatus.UNAUTHORIZED, 'Nobody is signed in')
  @Refuses(HttpStatus.CONFLICT, 'No setup was begun, or the account is locked')
  async turnOn(
    @Body({ schema: TwoStepConfirmation }) { password, code }: TwoStepConfirmation,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    const recoveryCodes = await this.accounts.withPassword(user.id, password, () =>
      this.twoStep.turnOn(user.id, code, sessionTokenOf(request)),
    );
    return { recoveryCodes };
  }

  /** Replaces the recovery codes, including those that were not used. */
  @Post('recovery-codes')
  @Returns(RecoveryCodes)
  @Refuses(HttpStatus.BAD_REQUEST, 'The password is wrong')
  @Refuses(HttpStatus.UNAUTHORIZED, 'Nobody is signed in')
  @Refuses(HttpStatus.CONFLICT, 'Two-step sign-in is off, or the account is locked')
  async renewRecoveryCodes(
    @Body({ schema: PasswordConfirmation }) { password }: PasswordConfirmation,
    @CurrentUser() user: User,
  ) {
    const recoveryCodes = await this.accounts.withPassword(user.id, password, () =>
      this.twoStep.renewRecoveryCodes(user.id),
    );
    return { recoveryCodes };
  }

  /** Turns it off, which System Administrators cannot do. */
  @Delete()
  @ReturnsNothing()
  @Refuses(HttpStatus.BAD_REQUEST, 'The password is wrong')
  @Refuses(HttpStatus.UNAUTHORIZED, 'Nobody is signed in')
  @Refuses(HttpStatus.CONFLICT, 'A role of the user needs it, or the account is locked')
  async turnOff(
    @Body({ schema: PasswordConfirmation }) { password }: PasswordConfirmation,
    @CurrentUser() user: User,
  ) {
    await this.accounts.withPassword(user.id, password, () => this.twoStep.turnOff(user));
  }
}
