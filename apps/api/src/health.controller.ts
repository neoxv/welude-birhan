import { Controller, Get, Inject } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { sql } from 'drizzle-orm';
import { Public } from './modules/identity/index.ts';
import { Database } from './platform/database/database.ts';

/** Tells Docker whether the API can do its work, which it cannot without its database. */
@ApiExcludeController()
@Controller('health')
export class HealthController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Public()
  @Get()
  async check() {
    await this.database.connection.execute(sql`SELECT 1`);
    return { status: 'ok' };
  }
}
