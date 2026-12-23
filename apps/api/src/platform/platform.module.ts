import { type DynamicModule, Module } from '@nestjs/common';
import { Clock } from './clock.ts';
import type { Config } from './config.ts';
import { CurrentActor } from './current-actor.ts';
import { Database } from './database/database.ts';

/** What every module may inject without importing anything. */
@Module({})
export class PlatformModule {
  static with(config: Config, clock: Clock): DynamicModule {
    return {
      module: PlatformModule,
      global: true,
      providers: [
        { provide: Clock, useValue: clock },
        CurrentActor,
        { provide: Database, useFactory: () => new Database(config.databaseUrl) },
      ],
      exports: [Clock, CurrentActor, Database],
    };
  }
}
