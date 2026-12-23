import { Inject, Injectable } from '@nestjs/common';
import type { MemberNumberFormat, MemberNumberFormatChange } from '@wbssms/shared/settings';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail, changesBetween } from '../audit/index.ts';
import { memberNumberFormat } from './tables.ts';

/** How new Member Numbers are written. The membership module issues them. */
@Injectable()
export class MemberNumbering {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  async format(): Promise<MemberNumberFormat> {
    const [format] = await this.database.connection.select().from(memberNumberFormat);
    return format!;
  }

  async change(changes: MemberNumberFormatChange): Promise<MemberNumberFormat> {
    return this.database.transaction(async () => {
      const [before] = await this.database.connection
        .select()
        .from(memberNumberFormat)
        .for('update');
      const after = { ...before!, ...changes };
      const changed = changesBetween(before!, after, { sensitive: [] });
      if (Object.keys(changed).length > 0) {
        await this.database.connection.update(memberNumberFormat).set(after);
        await this.audit.recordChange({
          action: 'settings.member_number_format_changed',
          recordType: 'settings.member_number_format',
          recordId: 'member_number_format',
          changes: changed,
        });
      }
      return after;
    });
  }
}
