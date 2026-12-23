import { Body, Controller, HttpStatus, Inject, Patch } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ChangePreferencesRequest, Preferences } from '@wbssms/shared/preferences';
import { eq } from 'drizzle-orm';
import { AnyUser, CurrentUser, type User } from '../../platform/access.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail, changesBetween } from '../audit/index.ts';
import { account } from './tables.ts';

@ApiTags('Identity')
@Controller('preferences')
export class PreferencesController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  /** Changes the language, the calendar or both, for the signed-in user. */
  @AnyUser({ beforeTwoStep: true })
  @Patch()
  @Returns(Preferences)
  @Refuses(HttpStatus.UNAUTHORIZED, 'Nobody is signed in')
  async change(
    @Body({ schema: ChangePreferencesRequest }) changes: ChangePreferencesRequest,
    @CurrentUser() user: User,
  ) {
    return this.database.transaction(async () => {
      const [before] = await this.database.connection
        .select(preferences)
        .from(account)
        .where(eq(account.id, user.id))
        .for('update');
      const [after] = await this.database.connection
        .update(account)
        .set(changes)
        .where(eq(account.id, user.id))
        .returning(preferences);
      const changed = changesBetween(before ?? null, after ?? null, { sensitive: [] });
      if (Object.keys(changed).length > 0) {
        await this.audit.recordChange({
          action: 'preferences.changed',
          recordType: 'identity.account',
          recordId: user.id,
          changes: changed,
        });
      }
      return after;
    });
  }
}

const preferences = { language: account.language, calendar: account.calendar };
