import { Body, Controller, Get, HttpStatus, Inject, Param, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  LinkablePeople,
  LinkablePeopleQuery,
  PersonLink,
  UserAccount,
} from '@wbssms/shared/identity';
import { z } from 'zod';
import { Allow, CurrentUser, type User } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { People } from '../people/index.ts';
import { LinkedPeople } from './linked-people.ts';
import { Users } from './users.ts';

const UserPath = z.object({ id: z.uuid() });

@ApiTags('Users')
@Allow('users.manage')
@Controller()
export class LinkedPersonController {
  constructor(
    @Inject(LinkedPeople) private readonly linkedPeople: LinkedPeople,
    @Inject(People) private readonly people: People,
    @Inject(Users) private readonly users: Users,
  ) {}

  /** Finds people on record by name, to say which of them a user is. */
  @Get('linkable-people')
  @Returns(LinkablePeople)
  async find(@Query({ schema: LinkablePeopleQuery }) { name }: LinkablePeopleQuery) {
    return { items: await this.people.named(name) };
  }

  /** Links another user's account to their own record in the register, or takes the link away. */
  @Put('users/:id/person')
  @Returns(UserAccount)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such user or person')
  @Refuses(HttpStatus.CONFLICT, 'It is your own account, for which someone else has to vouch')
  async link(
    @Param({ schema: UserPath }) { id }: z.infer<typeof UserPath>,
    @Body({ schema: PersonLink }) { personId }: PersonLink,
    @CurrentUser() user: User,
  ) {
    if (user.id === id) {
      throw new ApiError(HttpStatus.CONFLICT, 'identity.own_link', 'It is your own account');
    }
    await this.linkedPeople.link(id, personId);
    return this.users.find(id);
  }
}
