import { Body, Controller, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import {
  CardScan,
  CheckedIn,
  CheckInByName,
  FoundPeople,
  NameSearch,
  ScanResult,
} from '@wbssms/shared/attendance';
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

  /** Finds people by name, to check them in. The name is in the body, so no log of addresses has it. */
  @Post('name-search')
  @Returns(FoundPeople)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such Session')
  @Refuses(HttpStatus.CONFLICT, 'The Session is not open, or it is too early or late')
  search(
    @CurrentAccess() access: Access,
    @Param({ schema: SessionPath }) { id }: SessionPath,
    @Body({ schema: NameSearch }) { name }: NameSearch,
  ) {
    return this.sessions.whileOpen(id, access, (session) =>
      this.attendees.search(name, session, access),
    );
  }

  /** Checks someone in by name. A repeat gives what was recorded the first time. */
  @Post('check-ins')
  @Returns(CheckedIn)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such Session or person')
  @Refuses(HttpStatus.CONFLICT, 'Attendance cannot be taken now, or not of this person')
  byName(
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
    @Param({ schema: SessionPath }) { id }: SessionPath,
    @Body({ schema: CheckInByName }) chosen: CheckInByName,
  ) {
    return this.checkIn.byName(id, chosen, { user, access });
  }

  /** Checks in the owner of the Member Card that was scanned, or says why the card is refused. */
  @Post('scans')
  @Returns(ScanResult)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such Session')
  @Refuses(HttpStatus.CONFLICT, 'The Session is not open, or it is too early or late')
  byCard(
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
    @Param({ schema: SessionPath }) { id }: SessionPath,
    @Body({ schema: CardScan }) { text }: CardScan,
  ) {
    return this.checkIn.byCard(id, text, { user, access });
  }
}
