import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import PeopleModule from '../people/index.ts';
import SettingsModule from '../settings/index.ts';
import { AccessGuard } from './access.guard.ts';
import { AccountProtection } from './account-protection.ts';
import { Accounts } from './accounts.ts';
import { LinkMerge } from './link-merge.ts';
import { LinkedPeople } from './linked-people.ts';
import { LinkedPersonController } from './linked-person.controller.ts';
import { NoAccessFilter } from './no-access.filter.ts';
import { PasswordController } from './password.controller.ts';
import { PreferencesController } from './preferences.controller.ts';
import { SessionController } from './session.controller.ts';
import { Sessions } from './sessions.ts';
import { TwoStepController } from './two-step.controller.ts';
import { TwoStep } from './two-step.ts';
import { UsersController } from './users.controller.ts';
import { Users } from './users.ts';

@Module({
  imports: [PeopleModule, SettingsModule],
  controllers: [
    SessionController,
    PasswordController,
    TwoStepController,
    PreferencesController,
    UsersController,
    LinkedPersonController,
  ],
  providers: [
    AccountProtection,
    Accounts,
    LinkedPeople,
    LinkMerge,
    Sessions,
    TwoStep,
    Users,
    { provide: APP_GUARD, useClass: AccessGuard },
    { provide: APP_FILTER, useClass: NoAccessFilter },
  ],
  exports: [AccountProtection, Accounts, LinkedPeople, LinkMerge],
})
export class IdentityModule {}
