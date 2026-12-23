import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import SettingsModule from '../settings/index.ts';
import { AccessGuard } from './access.guard.ts';
import { Accounts } from './accounts.ts';
import { NoAccessFilter } from './no-access.filter.ts';
import { PreferencesController } from './preferences.controller.ts';
import { SessionController } from './session.controller.ts';
import { Sessions } from './sessions.ts';
import { UsersController } from './users.controller.ts';
import { Users } from './users.ts';

@Module({
  imports: [SettingsModule],
  controllers: [SessionController, PreferencesController, UsersController],
  providers: [
    Accounts,
    Sessions,
    Users,
    { provide: APP_GUARD, useClass: AccessGuard },
    { provide: APP_FILTER, useClass: NoAccessFilter },
  ],
  exports: [Accounts],
})
export class IdentityModule {}
