import { Body, Controller, Get, HttpStatus, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import {
  NewSessions,
  SessionDetails,
  SessionPeople,
  Sessions as SessionList,
  SessionsQuery,
} from '@wbssms/shared/attendance';
import { z } from 'zod';
import { AllowInSection, CurrentAccess } from '../../platform/access.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { Attendees } from './attendees.ts';
import { Sessions } from './sessions.ts';

const SessionPath = z.object({ id: z.uuid() });
type SessionPath = z.infer<typeof SessionPath>;

@ApiTags('Attendance')
@AllowInSection('sessions.run')
@Controller('attendance/sessions')
export class SessionsController {
  constructor(
    @Inject(Sessions) private readonly sessions: Sessions,
    @Inject(Attendees) private readonly attendees: Attendees,
  ) {}

  /** Lists the Sessions on some days that the user may run. */
  @Get()
  @Returns(SessionList)
  async list(
    @CurrentAccess() access: Access,
    @Query({ schema: SessionsQuery }) days: SessionsQuery,
  ) {
    return { items: await this.sessions.list(days, access) };
  }

  /** Creates one Session or a weekly series. */
  @Post()
  @Returns(SessionList, HttpStatus.CREATED)
  @Refuses(HttpStatus.BAD_REQUEST, 'The days are in the past, in the wrong order or too many')
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such Program')
  @Refuses(HttpStatus.CONFLICT, 'The Program already has a Session at one of these times')
  async create(
    @CurrentAccess() access: Access,
    @Body({ schema: NewSessions }) sessions: NewSessions,
  ) {
    return { items: await this.sessions.create(sessions, access) };
  }

  /** Shows one Session and how many have come. */
  @Get(':id')
  @Returns(SessionDetails)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such Session')
  async show(@CurrentAccess() access: Access, @Param({ schema: SessionPath }) { id }: SessionPath) {
    return this.attendees.details(await this.sessions.require(id, access), access);
  }

  /** Lists the Roster of a Session and everyone who came. */
  @Get(':id/people')
  @Returns(SessionPeople)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such Session')
  async people(
    @CurrentAccess() access: Access,
    @Param({ schema: SessionPath }) { id }: SessionPath,
  ) {
    return this.attendees.at(await this.sessions.require(id, access), access);
  }

  /** Opens a scheduled Session, so that people can be checked in. */
  @Post(':id/open')
  @Returns(SessionDetails)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such Session')
  @Refuses(HttpStatus.CONFLICT, 'The Session has already been opened, or it is too early or late')
  async open(@CurrentAccess() access: Access, @Param({ schema: SessionPath }) { id }: SessionPath) {
    return this.attendees.details(await this.sessions.open(id, access), access);
  }
}
