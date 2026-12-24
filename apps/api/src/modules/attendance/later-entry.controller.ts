import { Body, Controller, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import {
  CheckedIn,
  EnteredPerson,
  FoundPeople,
  NameSearch,
  NewLaterEntry,
  SessionDetails,
} from '@wbssms/shared/attendance';
import { z } from 'zod';
import { AllowInSection, CurrentAccess, CurrentUser, type User } from '../../platform/access.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { Attendees } from './attendees.ts';
import { LaterEntry } from './later-entry.ts';
import { Sessions } from './sessions.ts';

const SessionPath = z.object({ id: z.uuid() });
type SessionPath = z.infer<typeof SessionPath>;

/** Attendance that could not be taken at the door and is entered from a paper list. */
@ApiTags('Attendance')
@AllowInSection('attendance.correct')
@Controller('attendance/sessions/:id/later-entry')
export class LaterEntryController {
  constructor(
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(Attendees) private readonly attendees: Attendees,
    @Inject(LaterEntry) private readonly laterEntry: LaterEntry,
  ) {}

  /** Begins to enter the attendance of a past Session, until the day on which it would have locked. */
  @Post()
  @Returns(SessionDetails)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such Session')
  @Refuses(HttpStatus.CONFLICT, 'The Session is not over or is closed, or it is too late')
  async begin(
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
    @Param({ schema: SessionPath }) { id }: SessionPath,
    @Body({ schema: NewLaterEntry }) { reason }: NewLaterEntry,
  ) {
    return this.attendees.details(
      await this.sessions.beginLaterEntry(id, reason, { user, access }),
      access,
    );
  }

  /** Records someone who is on the paper list. A repeat gives what was recorded the first time. */
  @Post('people')
  @Returns(CheckedIn)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such Session or person')
  @Refuses(HttpStatus.CONFLICT, 'Nothing can be entered now, or not of this person')
  enter(
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
    @Param({ schema: SessionPath }) { id }: SessionPath,
    @Body({ schema: EnteredPerson }) entered: EnteredPerson,
  ) {
    return this.laterEntry.enter(id, entered, { user, access });
  }

  /** Finds people by name, to enter them. A POST, as no name belongs in an address. */
  @Post('name-search')
  @Returns(FoundPeople)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such Session')
  @Refuses(HttpStatus.CONFLICT, 'Nothing can be entered now')
  search(
    @CurrentAccess() access: Access,
    @Param({ schema: SessionPath }) { id }: SessionPath,
    @Body({ schema: NameSearch }) { name }: NameSearch,
  ) {
    return this.laterEntry.search(id, name, access);
  }
}
