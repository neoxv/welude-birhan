import { Body, Controller, Get, HttpStatus, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import { CheckedIn, CheckInByName, FoundPeople, NameSearch } from '@wbssms/shared/attendance';
import { z } from 'zod';
import { AllowInSection, CurrentAccess, CurrentUser, type User } from '../../platform/access.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { Attendees } from './attendees.ts';
import { CheckIn } from './check-in.ts';
import { Sessions } from './sessions.ts';

const SessionPath = z.object({ id: z.uuid() });
type SessionPath = z.infer<typeof SessionPath>;

/** What an operator does at the door, all of it only while the Session is open. */
@ApiTags('Attendance')
@AllowInSection('sessions.run')
@Controller('attendance/sessions/:id')
export class CheckInController {
  constructor(
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(Attendees) private readonly attendees: Attendees,
    @Inject(CheckIn) private readonly checkIn: CheckIn,
  ) {}

  /** Finds people by name, to check them in. */
  @Get('name-search')
  @Returns(FoundPeople)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such Session')
  @Refuses(HttpStatus.CONFLICT, 'The Session is not open, or it is too early or late')
  search(
    @CurrentAccess() access: Access,
    @Param({ schema: SessionPath }) { id }: SessionPath,
    @Query({ schema: NameSearch }) { name }: NameSearch,
  ) {
    return this.sessions.whileOpen(id, access, (session) =>
      this.attendees.search(name, session, access),
    );
  }

  /** Checks someone in by name. A repeat gives what was recorded the first time. */
  @Post('check-ins')
  @Returns(CheckedIn)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such Session or person')
  @Refuses(HttpStatus.CONFLICT, 'It is not a time to take attendance, or the Member is Terminated')
  byName(
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
    @Param({ schema: SessionPath }) { id }: SessionPath,
    @Body({ schema: CheckInByName }) { personId, reason }: CheckInByName,
  ) {
    return this.checkIn.checkIn(id, { personId, method: 'name', reason }, { user, access });
  }
}
