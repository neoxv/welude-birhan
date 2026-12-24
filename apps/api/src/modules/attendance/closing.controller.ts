import { Body, Controller, Get, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import {
  FoundPeople,
  NameSearch,
  NewCorrection,
  SessionDetails,
  Sessions as SessionList,
} from '@wbssms/shared/attendance';
import { z } from 'zod';
import { AllowInSection, CurrentAccess, CurrentUser, type User } from '../../platform/access.ts';
import { Refuses, Returns, ReturnsNothing } from '../../platform/contract.ts';
import { Attendees } from './attendees.ts';
import { Closing } from './closing.ts';
import { Corrections } from './corrections.ts';
import { Sessions } from './sessions.ts';

const SessionPath = z.object({ id: z.uuid() });
type SessionPath = z.infer<typeof SessionPath>;

/** The end of a Session, and what can be put right after it. */
@ApiTags('Attendance')
@Controller('attendance')
export class ClosingController {
  constructor(
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(Attendees) private readonly attendees: Attendees,
    @Inject(Closing) private readonly closing: Closing,
    @Inject(Corrections) private readonly corrections: Corrections,
  ) {}

  /** Lists the Sessions of any day that were left open and wait for someone to close them. */
  @AllowInSection('sessions.run')
  @Get('left-open-sessions')
  @Returns(SessionList)
  async leftOpen(@CurrentAccess() access: Access) {
    return { items: await this.sessions.leftOpen(access) };
  }

  /**
   * Closes an open Session. Whoever was expected and has no record becomes Excused or Absent. Until
   * when it can be corrected is fixed now, and that day may have passed.
   */
  @AllowInSection('sessions.run')
  @Post('sessions/:id/close')
  @Returns(SessionDetails)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such Session')
  @Refuses(HttpStatus.CONFLICT, 'The Session has not begun, is not open, or is already closed')
  async close(
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
    @Param({ schema: SessionPath }) { id }: SessionPath,
  ) {
    return this.attendees.details(await this.closing.close(id, { user, access }), access);
  }

  /** Corrects what is recorded about one person at a closed Session, or adds someone who came. */
  @AllowInSection('attendance.correct')
  @Post('sessions/:id/corrections')
  @ReturnsNothing()
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such Session or person')
  @Refuses(HttpStatus.CONFLICT, 'The Session is not closed or is locked, or this cannot be')
  correct(
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
    @Param({ schema: SessionPath }) { id }: SessionPath,
    @Body({ schema: NewCorrection }) correction: NewCorrection,
  ) {
    return this.corrections.correct(id, correction, { user, access });
  }

  /** Finds people by name, to add someone who came to a closed Session and was not checked in. A POST, as no name belongs in an address. */
  @AllowInSection('attendance.correct')
  @Post('sessions/:id/corrections/name-search')
  @Returns(FoundPeople)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such Session')
  @Refuses(HttpStatus.CONFLICT, 'The Session is not closed, or is locked')
  search(
    @CurrentAccess() access: Access,
    @Param({ schema: SessionPath }) { id }: SessionPath,
    @Body({ schema: NameSearch }) { name }: NameSearch,
  ) {
    return this.corrections.search(id, name, access);
  }
}
