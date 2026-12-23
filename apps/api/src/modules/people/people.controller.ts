import { Controller, Get, HttpStatus, Inject, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import { ageOn } from '@wbssms/shared/calendar';
import { People as PeoplePage, PeopleQuery, PersonProfile } from '@wbssms/shared/people';
import { z } from 'zod';
import { AllowInSection, CurrentAccess, requireAccess } from '../../platform/access.ts';
import { Clock } from '../../platform/clock.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { AuditTrail } from '../audit/index.ts';
import { People, type PersonOnDay } from './people.ts';

const PersonPath = z.object({ id: z.uuid() });

@ApiTags('People')
@Controller('people')
export class PeopleController {
  constructor(
    @Inject(People) private readonly people: People,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
  ) {}

  /** Lists the people whom the user may see, with basic details only. */
  @AllowInSection('basic_details.view')
  @Get()
  @Returns(PeoplePage)
  list(@CurrentAccess() access: Access, @Query({ schema: PeopleQuery }) { page }: PeopleQuery) {
    return this.people.page(access.sections('basic_details.view'), page);
  }

  /** Shows one person. A view of a child's personal details is logged. */
  @AllowInSection('basic_details.view')
  @Get(':id')
  @Returns(PersonProfile)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  async show(
    @CurrentAccess() access: Access,
    @Param({ schema: PersonPath }) { id }: z.infer<typeof PersonPath>,
  ) {
    const found = await this.people.require(id);
    requireAccess(access, 'basic_details.view', { sectionId: found.sectionId, personId: id });
    if (this.#isChild(found) && access.may('personal_details.view', found)) {
      await this.audit.recordEvent({
        action: 'people.child_details_viewed',
        recordType: 'people.person',
        recordId: id,
        personId: id,
      });
    }
    return this.people.profile(id);
  }

  #isChild({ birthDate }: PersonOnDay): boolean {
    return birthDate !== null && ageOn(birthDate.date, this.clock.today()) < 18;
  }
}
