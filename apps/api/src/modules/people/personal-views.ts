import { Inject, Injectable } from '@nestjs/common';
import { isMinor, type RecordedDate } from '@wbssms/shared/calendar';
import { Clock } from '../../platform/clock.ts';
import { AuditTrail } from '../audit/index.ts';
import { Family } from './family.ts';

/** Someone whose details are shown. Without a birth date it is not known that they are a child. */
interface Seen {
  id: string;
  birthDate?: RecordedDate | null | undefined;
}

/** Logs who looks at details that the school protects. */
@Injectable()
export class PersonalViews {
  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Family) private readonly family: Family,
  ) {}

  /**
   * Call it before answering with the personal details of these people, past ones too. A view is
   * logged for each who is a child, and for each child whose guardian is among them. Say if their
   * family is shown as well.
   */
  async record(
    seen: Seen | readonly Seen[],
    how: 'as guardian' | 'with family' = 'as guardian',
  ): Promise<void> {
    const people = [seen].flat();
    const children = people.filter(({ birthDate }) =>
      isMinor(birthDate ?? null, this.clock.today()),
    );
    await this.audit.recordEvents(
      children.map(({ id }) => ({
        action: 'people.child_details_viewed',
        recordType: 'people.person',
        recordId: id,
        personId: id,
      })),
    );
    await this.family.recordGuardianView(
      people.map(({ id }) => id),
      how,
    );
  }
}
