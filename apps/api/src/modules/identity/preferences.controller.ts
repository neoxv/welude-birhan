import { Body, Controller, HttpStatus, Inject, Patch } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ChangePreferencesRequest, Preferences } from '@wbssms/shared/preferences';
import { eq } from 'drizzle-orm';
import { Refuses, Returns } from '../../platform/contract.ts';
import { Database } from '../../platform/database/database.ts';
import { CurrentUser, type User } from './access.ts';
import { account } from './tables.ts';

@ApiTags('Identity')
@Controller('preferences')
export class PreferencesController {
  constructor(@Inject(Database) private readonly database: Database) {}

  /** Changes the language, the calendar or both, for the signed-in user. */
  @Patch()
  @Returns(Preferences)
  @Refuses(HttpStatus.UNAUTHORIZED, 'Nobody is signed in')
  async change(
    @Body({ schema: ChangePreferencesRequest }) changes: ChangePreferencesRequest,
    @CurrentUser() user: User,
  ) {
    const [saved] = await this.database.connection
      .update(account)
      .set(changes)
      .where(eq(account.id, user.id))
      .returning({ language: account.language, calendar: account.calendar });
    return saved;
  }
}
