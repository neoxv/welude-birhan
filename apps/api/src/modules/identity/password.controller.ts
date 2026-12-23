import { Body, Controller, HttpStatus, Inject, Put, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PasswordChange } from '@wbssms/shared/identity';
import type { Request } from 'express';
import { AnyUser, CurrentUser, type User } from '../../platform/access.ts';
import { Refuses, ReturnsNothing } from '../../platform/contract.ts';
import { Accounts } from './accounts.ts';
import { sessionTokenOf } from './session-cookie.ts';

@ApiTags('Identity')
@Controller('password')
export class PasswordController {
  constructor(@Inject(Accounts) private readonly accounts: Accounts) {}

  /** Changes the signed-in user's own password, which ends their other sessions. */
  @AnyUser({ beforeTwoStep: true })
  @Put()
  @ReturnsNothing()
  @Refuses(HttpStatus.BAD_REQUEST, 'The present password is wrong, which counts as an attempt')
  @Refuses(HttpStatus.UNAUTHORIZED, 'Nobody is signed in')
  @Refuses(HttpStatus.CONFLICT, 'The account is locked')
  async change(
    @Body({ schema: PasswordChange }) change: PasswordChange,
    @CurrentUser() user: User,
    @Req() request: Request,
  ) {
    await this.accounts.changePassword(user.id, change, sessionTokenOf(request));
  }
}
