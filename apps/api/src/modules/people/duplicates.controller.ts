import { Body, Controller, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import { isMinor, recordBirth } from '@wbssms/shared/calendar';
import { DuplicateSearch, PossibleDuplicates, SamePerson } from '@wbssms/shared/duplicates';
import { z } from 'zod';
import { AllowInSection, CurrentAccess } from '../../platform/access.ts';
import { Clock } from '../../platform/clock.ts';
import { Refuses, Returns, ReturnsNothing } from '../../platform/contract.ts';
import { AuditTrail } from '../audit/index.ts';
import { Duplicates } from './duplicates.ts';
import { Family } from './family.ts';
import { People } from './people.ts';

const PersonPath = z.object({ id: z.uuid() });

@ApiTags('Duplicates')
@Controller('duplicates')
export class DuplicatesController {
  constructor(
    @Inject(Duplicates) private readonly duplicates: Duplicates,
    @Inject(Family) private readonly family: Family,
    @Inject(People) private readonly people: People,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  /**
   * Shows whom someone new resembles. It is a POST so that no name or phone is in an address. Seeing
   * a child, or the guardian of one, is logged as it is on their profile.
   */
  @AllowInSection('people.register', 'personal_details.edit')
  @Post('search')
  @Returns(PossibleDuplicates)
  @Refuses(HttpStatus.NOT_FOUND, 'There is nobody with the id in onRecordAs')
  async search(
    @CurrentAccess() access: Access,
    @Body({ schema: DuplicateSearch }) { as, guardianId, onRecordAs, ...search }: DuplicateSearch,
  ): Promise<PossibleDuplicates> {
    const today = this.clock.today();
    if (onRecordAs) await this.people.requireFor(access, 'people.register', onRecordAs);
    const guardianPhones = guardianId
      ? await this.family.phonesOfChosen(guardianId, access)
      : search.guardianPhones;
    const found = await this.duplicates.find(
      {
        ...search,
        guardianPhones,
        birthDate: (search.birthDate && recordBirth(search.birthDate, today)) ?? null,
      },
      this.family.reach(as, access),
      onRecordAs,
    );
    for (const { id, birthDate } of found.items) {
      if (isMinor(birthDate ?? null, today)) {
        await this.audit.recordEvent({
          action: 'people.child_details_viewed',
          recordType: 'people.person',
          recordId: id,
          personId: id,
        });
      }
      await this.family.recordGuardianView(id, 'with family');
    }
    return found;
  }

  /** Records that the new person is this one, who is on record, and so is not recorded again. */
  @AllowInSection('people.register', 'personal_details.edit')
  @Post(':id/same-person')
  @ReturnsNothing()
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  async samePerson(
    @CurrentAccess() access: Access,
    @Param({ schema: PersonPath }) { id }: z.infer<typeof PersonPath>,
    @Body({ schema: SamePerson }) { as }: SamePerson,
  ): Promise<void> {
    await this.family.requireReach(id, as, access);
    await this.duplicates.recognise(id);
  }
}
