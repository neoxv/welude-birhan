import { Body, Controller, Delete, Get, HttpStatus, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentSession, SignInRequest } from '@wbssms/shared/identity';
import type { Request, Response } from 'express';
import { ApiError } from '../../platform/api-error.ts';
import { Refuses, Returns, ReturnsNothing } from '../../platform/contract.ts';
import { Public, Session } from './access.ts';
import { Accounts } from './accounts.ts';
import { SESSION_COOKIE, sessionCookieOptions, sessionTokenOf } from './session-cookie.ts';
import { Sessions } from './sessions.ts';

@ApiTags('Identity')
@Controller('session')
export class SessionController {
  constructor(
    @Inject(Accounts) private readonly accounts: Accounts,
    @Inject(Sessions) private readonly sessions: Sessions,
  ) {}

  /** Signs in. */
  @Public()
  @Post()
  @Returns(CurrentSession, HttpStatus.CREATED)
  @Refuses(HttpStatus.UNAUTHORIZED, 'The username or the password is wrong')
  async signIn(
    @Body({ schema: SignInRequest }) credentials: SignInRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const accountId = await this.accounts.verify(credentials);
    if (!accountId) {
      throw new ApiError(
        HttpStatus.UNAUTHORIZED,
        'identity.invalid_credentials',
        'The username or the password is wrong',
      );
    }
    await this.endSessionOf(request);
    const token = await this.sessions.start(accountId);
    response.cookie(SESSION_COOKIE, token, sessionCookieOptions);
    return this.sessions.find(token);
  }

  /** Tells who is signed in. */
  @Get()
  @Returns(CurrentSession)
  @Refuses(HttpStatus.UNAUTHORIZED, 'Nobody is signed in')
  current(@Session() session: CurrentSession) {
    return session;
  }

  /** Signs out. */
  @Delete()
  @ReturnsNothing()
  @Refuses(HttpStatus.UNAUTHORIZED, 'Nobody is signed in')
  async signOut(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.endSessionOf(request);
    response.clearCookie(SESSION_COOKIE, sessionCookieOptions);
  }

  private async endSessionOf(request: Request): Promise<void> {
    const token = sessionTokenOf(request);
    if (token) await this.sessions.end(token);
  }
}
