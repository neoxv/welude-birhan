import { Inject, Injectable } from '@nestjs/common';
import type { Thresholds as Values, ThresholdsChange } from '@wbssms/shared/settings';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail, changesBetween } from '../audit/index.ts';
import { thresholds } from './tables.ts';

/** The numbers behind the rules, which a System Administrator can change. */
@Injectable()
export class Thresholds {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  /** As they are now. Read them each time a rule needs one: a change applies at once. */
  async current(): Promise<Values> {
    const [values] = await this.database.connection.select().from(thresholds);
    return values!;
  }

  async change(changes: ThresholdsChange): Promise<Values> {
    return this.database.transaction(async () => {
      const [before] = await this.database.connection.select().from(thresholds).for('update');
      const after = { ...before!, ...changes };
      const changed = changesBetween(before!, after, { sensitive: [] });
      if (Object.keys(changed).length > 0) {
        await this.database.connection.update(thresholds).set(after);
        await this.audit.recordChange({
          action: 'settings.thresholds_changed',
          recordType: 'settings.thresholds',
          recordId: 'thresholds',
          changes: changed,
        });
      }
      return after;
    });
  }
}
