import { Inject, Injectable } from '@nestjs/common';
import { isMinor } from '@wbssms/shared/calendar';
import { Clock } from '../../platform/clock.ts';
import { AuditTrail } from '../audit/index.ts';
import { Family } from './family.ts';
import type { PersonOnDay } from './people.ts';

/** Logs who looks at details that the school protects. */
@Injectable()
export class PersonalViews {
  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Family) private readonly family: Family,
  ) {}

  /**
   * Call it before answering with someone's personal details, past ones too. A view is logged if they
   * are a child, or the guardian of one. Say if their family is shown as well.
   */
  async record(
    { id, birthDate }: PersonOnDay,
    seen: 'as guardian' | 'with family' = 'as guardian',
  ): Promise<void> {
    if (isMinor(birthDate, this.clock.today())) {
      await this.audit.recordEvent({
        action: 'people.child_details_viewed',
        recordType: 'people.person',
        recordId: id,
        personId: id,
      });
    }
    await this.family.recordGuardianView(id, seen);
  }
}
