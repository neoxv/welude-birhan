import { Injectable } from '@nestjs/common';
import type { Role } from '@wbssms/shared/identity';

/**
 * The limits that protect accounts, all in one place. The settings module (#7) is to own the first
 * two: read them from its public interface here, and nothing else has to change.
 */
@Injectable()
export class AccountProtection {
  /** An account locks at this many failed attempts since the last complete sign-in. */
  failedAttemptLimit(): Promise<number> {
    return Promise.resolve(5);
  }

  /** A session ends after this many minutes in which the user did nothing. */
  idleMinutes(): Promise<number> {
    return Promise.resolve(30);
  }

  /** Whether someone with these roles can do nothing without two-step sign-in. No setting changes it. */
  needsTwoStep(roles: readonly Role[]): boolean {
    return roles.includes('system_administrator');
  }
}
