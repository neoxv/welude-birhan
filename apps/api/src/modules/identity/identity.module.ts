import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Accounts } from './accounts.ts';
import { SessionController } from './session.controller.ts';
import { SessionGuard } from './session.guard.ts';
import { Sessions } from './sessions.ts';

@Module({
  controllers: [SessionController],
  providers: [Accounts, Sessions, { provide: APP_GUARD, useClass: SessionGuard }],
  exports: [Accounts],
})
export class IdentityModule {}
