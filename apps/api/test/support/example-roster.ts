import { Body, Controller, Get, HttpCode, Inject, Module, Post, Query } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import { IsoDate, RecordedDate } from '@wbssms/shared/calendar';
import { PersonSummary } from '@wbssms/shared/people';
import { PeopleSearch } from '@wbssms/shared/people-search';
import { z } from 'zod';
import PeopleModule, { People, PeopleFinder } from '../../src/modules/people/index.ts';
import { AnyUser, CurrentAccess } from '../../src/platform/access.ts';
import { Returns } from '../../src/platform/contract.ts';

const Ids = z.string().transform((ids) => ids.split(','));
const Found = z.object({
  items: z.array(PersonSummary.extend({ birthDate: RecordedDate.nullable() })),
});
const Report = z.object({ search: PeopleSearch, day: IsoDate.optional() });
const Question = z.object({ ids: Ids, day: IsoDate.optional() });

/** Asks for people the way that attendance, cards and reports do. */
@AnyUser()
@Controller('example-roster')
class ExampleRosterController {
  constructor(
    @Inject(People) private readonly people: People,
    @Inject(PeopleFinder) private readonly finder: PeopleFinder,
  ) {}

  @Get('sections')
  @Returns(Found)
  async inSections(@Query({ schema: Question }) { ids, day }: z.infer<typeof Question>) {
    return { items: await this.people.inSections(ids, day) };
  }

  @Get('people')
  @Returns(Found)
  async byIds(@Query({ schema: Question }) { ids, day }: z.infer<typeof Question>) {
    const found = await this.people.byIds(ids, day);
    return { items: ids.flatMap((id) => found.get(id) ?? []) };
  }

  @Post('report')
  @HttpCode(200)
  @Returns(Found)
  async report(
    @CurrentAccess() access: Access,
    @Body({ schema: Report }) { search, day }: z.infer<typeof Report>,
  ) {
    return {
      items: await this.finder.all(search, access, {
        needs: 'reports.view',
        ...(day && { day }),
      }),
    };
  }

  @Get('person')
  @Returns(PersonSummary)
  person(@Query({ schema: z.object({ id: z.uuid() }) }) { id }: { id: string }) {
    return this.people.require(id);
  }
}

@Module({ imports: [PeopleModule], controllers: [ExampleRosterController] })
export class ExampleRosterModule {}
