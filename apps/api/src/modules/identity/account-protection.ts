import { Inject, Injectable } from '@nestjs/common';
import type { Role } from '@wbssms/shared/identity';
import { Thresholds } from '../settings/index.ts';

/** The rules that protect accounts, all in one place. Two of the numbers are settings. */
@Injectable()
export class AccountProtection {
  constructor(@Inject(Thresholds) private readonly thresholds: Thresholds) {}

  /** An account locks at this many failed attempts since the last complete sign-in. */
  async failedAttemptLimit(): Promise<number> {
    return (await this.thresholds.current()).failedAttempts;
  }

  /** A session ends after this many minutes in which the user did nothing. */
  async idleMinutes(): Promise<number> {
    return (await this.thresholds.current()).idleMinutes;
  }

  /** Whether someone with these roles can do nothing without two-step sign-in. No setting changes it. */
  needsTwoStep(roles: readonly Role[]): boolean {
    return roles.includes('system_administrator');
  }
}
