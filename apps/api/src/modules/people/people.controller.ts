import { Controller, Get, HttpStatus, Inject, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import { People as PeoplePage, PeopleQuery, PersonProfile } from '@wbssms/shared/people';
import { z } from 'zod';
import { AllowInSection, CurrentAccess } from '../../platform/access.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { People } from './people.ts';
import { PersonalViews } from './personal-views.ts';

const PersonPath = z.object({ id: z.uuid() });

@ApiTags('People')
@Controller('people')
export class PeopleController {
  constructor(
    @Inject(People) private readonly people: People,
    @Inject(PersonalViews) private readonly views: PersonalViews,
  ) {}

  /** Lists the people whom the user may see, with basic details only. */
  @AllowInSection('basic_details.view')
  @Get()
  @Returns(PeoplePage)
  list(@CurrentAccess() access: Access, @Query({ schema: PeopleQuery }) { page }: PeopleQuery) {
    return this.people.page(access.sections('basic_details.view'), page);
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
    if (access.may('personal_details.view', found)) await this.views.record(found);
    return this.people.profile(id);
  }
}
