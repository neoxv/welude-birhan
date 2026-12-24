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
  Put,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  NewGrant,
  NewUser,
  PasswordReset,
  UserAccount,
  UserAccounts,
  UserChange,
} from '@wbssms/shared/identity';
import { z } from 'zod';
import { Allow, CurrentUser, type User } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Refuses, Returns, ReturnsNothing } from '../../platform/contract.ts';
import { Accounts } from './accounts.ts';
import { TwoStep } from './two-step.ts';
import { Users } from './users.ts';

const UserPath = z.object({ id: z.uuid() });
const GrantPath = z.object({ id: z.uuid(), grantId: z.uuid() });

@ApiTags('Users')
@Allow('users.manage')
@Controller('users')
export class UsersController {
  constructor(
    @Inject(Users) private readonly users: Users,
    @Inject(Accounts) private readonly accounts: Accounts,
    @Inject(TwoStep) private readonly twoStep: TwoStep,
  ) {}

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

  /** Unlocks another user's account after too many failed attempts. */
  @Post(':id/unlock')
  @Returns(UserAccount)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such user')
  @Refuses(HttpStatus.CONFLICT, 'It is your own account, whose password could be guessed on and on')
  async unlock(
    @Param({ schema: UserPath }) { id }: z.infer<typeof UserPath>,
    @CurrentUser() user: User,
  ) {
    refuseOwnAccount(user, id);
    await this.accounts.unlock(id);
    return this.users.find(id);
  }

  /** Gives another user a new password, which unlocks the account and ends its sessions. */
  @Put(':id/password')
  @ReturnsNothing()
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such user')
  @Refuses(HttpStatus.CONFLICT, 'It is your own account, for which the present password is needed')
  async resetPassword(
    @Param({ schema: UserPath }) { id }: z.infer<typeof UserPath>,
    @Body({ schema: PasswordReset }) { password }: PasswordReset,
    @CurrentUser() user: User,
  ) {
    refuseOwnAccount(user, id);
    await this.accounts.resetPassword(id, password);
  }

  /**
   * Turns off two-step sign-in for another user who lost both the phone and the recovery codes. It
   * ends their sessions.
   */
  @Delete(':id/two-step')
  @ReturnsNothing()
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such user')
  @Refuses(HttpStatus.CONFLICT, 'It is your own account, for which the present password is needed')
  async resetTwoStep(
    @Param({ schema: UserPath }) { id }: z.infer<typeof UserPath>,
    @CurrentUser() user: User,
  ) {
    refuseOwnAccount(user, id);
    await this.twoStep.reset(id);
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

/** An unattended computer must not be enough to take over the account that is signed in there. */
function refuseOwnAccount(user: User, id: string): void {
  if (user.id !== id) return;
  throw new ApiError(HttpStatus.CONFLICT, 'identity.own_account', 'It is your own account');
}
