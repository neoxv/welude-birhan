import type { IsoDate } from '@wbssms/shared/calendar';
import { and, gte, isNull, lte, or, type SQL } from 'drizzle-orm';
import { roleGrant } from './tables.ts';

/** In a query of `role_grant`: those that give their role on this day. */
export const grantsInForce = (day: IsoDate): SQL =>
  and(
    isNull(roleGrant.withdrawnAt),
    lte(roleGrant.startsOn, day),
    or(isNull(roleGrant.endsOn), gte(roleGrant.endsOn, day)),
  )!;
