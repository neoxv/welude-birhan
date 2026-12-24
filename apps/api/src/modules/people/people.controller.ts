import { Body, Controller, Get, HttpStatus, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import { isMinor } from '@wbssms/shared/calendar';
import { People as PeoplePage, PeopleQuery, PersonProfile } from '@wbssms/shared/people';
import { PeopleSearchPage } from '@wbssms/shared/people-search';
import { z } from 'zod';
import { AllowInSection, CurrentAccess } from '../../platform/access.ts';
import { Clock } from '../../platform/clock.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { AuditTrail } from '../audit/index.ts';
import { Family } from './family.ts';
import { PeopleFinder } from './people-finder.ts';
import { People } from './people.ts';

const PersonPath = z.object({ id: z.uuid() });

@ApiTags('People')
@Controller('people')
export class PeopleController {
  constructor(
    @Inject(People) private readonly people: People,
    @Inject(PeopleFinder) private readonly finder: PeopleFinder,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Family) private readonly family: Family,
  ) {}

  /** Lists the people whom the user may see, with basic details only. */
  @AllowInSection('basic_details.view')
  @Get()
  @Returns(PeoplePage)
  list(@CurrentAccess() access: Access, @Query({ schema: PeopleQuery }) { page }: PeopleQuery) {
    return this.finder.page({ page }, access);
  }

  /**
   * Finds people by a text and filters, of those whom the user may see, with basic details only. It
   * is a POST so that no name or phone is in an address.
   */
  @AllowInSection('basic_details.view')
  @Post('search')
  @Returns(PeoplePage)
  search(
    @CurrentAccess() access: Access,
    @Body({ schema: PeopleSearchPage }) search: PeopleSearchPage,
  ) {
    return this.finder.page(search, access);
  }

  /** Shows one person. A view of the personal details of a child, or of a child's guardian, is logged. */
  @AllowInSection('basic_details.view')
  @Get(':id')
  @Returns(PersonProfile)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  async show(
    @CurrentAccess() access: Access,
    @Param({ schema: PersonPath }) { id }: z.infer<typeof PersonPath>,
  ) {
    const found = await this.people.requireFor(access, 'basic_details.view', id);
    if (access.may('personal_details.view', found)) {
      if (isMinor(found.birthDate, this.clock.today())) {
        await this.audit.recordEvent({
          action: 'people.child_details_viewed',
          recordType: 'people.person',
          recordId: id,
          personId: id,
        });
      }
      await this.family.recordGuardianView(id, 'as guardian');
    }
    return this.people.profile(id);
  }
}
