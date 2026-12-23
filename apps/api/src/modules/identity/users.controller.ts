import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { NewGrant, NewUser, UserAccount, UserAccounts, UserChange } from '@wbssms/shared/identity';
import { z } from 'zod';
import { Allow } from '../../platform/access.ts';
import { Refuses, Returns, ReturnsNothing } from '../../platform/contract.ts';
import { Users } from './users.ts';

const UserPath = z.object({ id: z.uuid() });
const GrantPath = z.object({ id: z.uuid(), grantId: z.uuid() });

@ApiTags('Users')
@Allow('users.manage')
@Controller('users')
export class UsersController {
  constructor(@Inject(Users) private readonly users: Users) {}

  /** Lists every account by username. */
  @Get()
  @Returns(UserAccounts)
  async list() {
    return { items: await this.users.list() };
  }

  /** Creates an account without any role. */
  @Post()
  @Returns(UserAccount, HttpStatus.CREATED)
  @Refuses(HttpStatus.CONFLICT, 'The username is taken')
  create(@Body({ schema: NewUser }) user: NewUser) {
    return this.users.create(user);
  }

  /** Shows one account. */
  @Get(':id')
  @Returns(UserAccount)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such user')
  show(@Param({ schema: UserPath }) { id }: z.infer<typeof UserPath>) {
    return this.users.find(id);
  }

  /** Deactivates an account, which ends its sessions, or activates it again. */
  @Patch(':id')
  @Returns(UserAccount)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such user')
  @Refuses(HttpStatus.CONFLICT, 'Nobody else is a System Administrator without an end date')
  change(
    @Param({ schema: UserPath }) { id }: z.infer<typeof UserPath>,
    @Body({ schema: UserChange }) { active }: UserChange,
  ) {
    return this.users.setActive(id, active);
  }

  /** Grants a role, which ends the user's sessions. */
  @Post(':id/grants')
  @Returns(UserAccount, HttpStatus.CREATED)
  @Refuses(HttpStatus.BAD_REQUEST, 'The dates or the Section do not suit the role')
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such user')
  @Refuses(HttpStatus.CONFLICT, 'The user already has this role at that time')
  grant(
    @Param({ schema: UserPath }) { id }: z.infer<typeof UserPath>,
    @Body({ schema: NewGrant }) grant: NewGrant,
  ) {
    return this.users.grant(id, grant);
  }

  /** Withdraws a role at once, which ends the user's sessions. */
  @Delete(':id/grants/:grantId')
  @ReturnsNothing()
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such user, or they do not have this grant')
  @Refuses(HttpStatus.CONFLICT, 'Nobody else is a System Administrator without an end date')
  withdraw(@Param({ schema: GrantPath }) { id, grantId }: z.infer<typeof GrantPath>) {
    return this.users.withdraw(id, grantId);
  }
}
