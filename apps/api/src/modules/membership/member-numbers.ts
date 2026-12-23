import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { type IsoDate, toEthiopian } from '@wbssms/shared/calendar';
import { writeMemberNumber } from '@wbssms/shared/settings';
import { sql } from 'drizzle-orm';
import { ApiError } from '../../platform/api-error.ts';
import { Database } from '../../platform/database/database.ts';
import { MemberNumbering } from '../settings/index.ts';
import { numberSequence } from './tables.ts';

@Injectable()
export class MemberNumbers {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberNumbering) private readonly numbering: MemberNumbering,
  ) {}

  /**
   * Issues the next number for this Section letter and the Ethiopian year of joining. It locks the
   * row of that letter and year, so everyone else who needs one waits until the transaction ends:
   * call it as late in the transaction as possible.
   */
  async issue(letter: string, joinedOn: IsoDate): Promise<string> {
    const year = toEthiopian(joinedOn).year % 100;
    const [issued] = await this.database.connection
      .insert(numberSequence)
      .values({ letter, year, lastIssued: 1 })
      .onConflictDoUpdate({
        target: [numberSequence.letter, numberSequence.year],
        set: { lastIssued: sql`${numberSequence.lastIssued} + 1` },
      })
      .returning();
    const sequence = issued!.lastIssued;
    const format = await this.numbering.format();
    if (sequence >= 10 ** format.sequenceDigits) {
      throw new ApiError(
        HttpStatus.CONFLICT,
        'membership.numbers_used_up',
        `Every number for ${letter} and the year ${year} has been issued. More digits make more`,
      );
    }
    return writeMemberNumber({ letter, year, sequence }, format);
  }
}
