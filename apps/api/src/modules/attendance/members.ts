import { Injectable } from '@nestjs/common';
import type { IsoDate } from '@wbssms/shared/calendar';

/** What attendance needs to know about someone's Membership on a day. */
export interface MemberOnDay {
  memberNumber: string;
  category: 'child' | 'candidate' | 'regular' | 'special_regular' | 'honorary';
  status: 'probation' | 'active' | 'on_leave' | 'suspended' | 'terminated';
}

/**
 * The one place where attendance asks about Memberships. There are none before the membership module
 * (#11), which `on` then has to ask. That brings the Member Numbers, and takes those who are not
 * expected off the Roster: Terminated, Special Regular and Honorary Members.
 */
@Injectable()
export class Members {
  /** The Memberships that these people hold on that day, by the id of the person. */
  readonly on: (personIds: readonly string[], day: IsoDate) => Promise<Map<string, MemberOnDay>> =
    () => Promise.resolve(new Map());
}
