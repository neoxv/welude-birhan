import { Body, Controller, Delete, Get, HttpStatus, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CurrentSession, SignInRequest } from '@wbssms/shared/identity';
import type { Request, Response } from 'express';
import { AnyUser, Public, Session } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Refuses, Returns, ReturnsNothing } from '../../platform/contract.ts';
import { CurrentActor } from '../../platform/current-actor.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail } from '../audit/index.ts';
import { Accounts } from './accounts.ts';
import { SESSION_COOKIE, sessionCookieOptions, sessionTokenOf } from './session-cookie.ts';
import { Sessions } from './sessions.ts';

@ApiTags('Identity')
@Controller('session')
export class SessionController {
  constructor(
    @Inject(Accounts) private readonly accounts: Accounts,
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(CurrentActor) private readonly actor: CurrentActor,
    @Inject(Database) private readonly database: Database,
  ) {}

  /** Signs in. */
  @Public()
  @Post()
  @Returns(CurrentSession, HttpStatus.CREATED)
  @Refuses(
    HttpStatus.UNAUTHORIZED,
    'The username or the password is wrong, or the account is locked. It does not say which',
  )
  async signIn(
    @Body({ schema: SignInRequest }) credentials: SignInRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const checked = await this.accounts.checkPassword(credentials);
    const outcome = await this.database.transaction(async () => {
      const admitted = await this.accounts.admit(checked);
      if ('refused' in admitted) return admitted;
      const { user } = admitted;
      this.actor.set(user);
      await this.endSessionOf(request);
      await this.audit.recordChange({
        action: 'identity.signed_in',
        recordType: 'identity.account',
        recordId: user.id,
      });
      return { token: await this.sessions.start(user.id) };
    });
    // Refused out here, because an error inside the transaction would undo the count of attempts.
    if ('refused' in outcome) {
      throw new ApiError(
        HttpStatus.UNAUTHORIZED,
        'identity.invalid_credentials',
        'The username or the password is wrong, or the account is locked',
      );
    }
    const { token } = outcome;
    response.cookie(SESSION_COOKIE, token, sessionCookieOptions);
    return this.sessions.find(token);
  }

  /** Tells who is signed in. */
  @AnyUser()
  @Get()
  @Returns(CurrentSession)
  @Refuses(HttpStatus.UNAUTHORIZED, 'Nobody is signed in')
  current(@Session() session: CurrentSession) {
    return session;
  }

  /** Signs out. */
  @AnyUser()
  @Delete()
  @ReturnsNothing()
  @Refuses(HttpStatus.UNAUTHORIZED, 'Nobody is signed in')
  async signOut(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    await this.database.transaction(() => this.endSessionOf(request));
    response.clearCookie(SESSION_COOKIE, sessionCookieOptions);
  }

  private async endSessionOf(request: Request): Promise<void> {
    const token = sessionTokenOf(request);
    const accountId = token && (await this.sessions.end(token));
    if (!accountId) return;
    await this.audit.recordChange({
      action: 'identity.signed_out',
      recordType: 'identity.account',
      recordId: accountId,
    });
  }
}
