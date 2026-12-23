import { Controller, Get, Inject, Module, Query } from '@nestjs/common';
import { IsoDate, RecordedDate } from '@wbssms/shared/calendar';
import { PersonSummary } from '@wbssms/shared/people';
import { z } from 'zod';
import PeopleModule, { People } from '../../src/modules/people/index.ts';
import { AnyUser } from '../../src/platform/access.ts';
import { Returns } from '../../src/platform/contract.ts';

const Ids = z.string().transform((ids) => ids.split(','));
const Found = z.object({
  items: z.array(PersonSummary.extend({ birthDate: RecordedDate.nullable() })),
});
const Question = z.object({ ids: Ids, day: IsoDate.optional() });

/** Asks for people the way that attendance, cards and reports do. */
@AnyUser()
@Controller('example-roster')
class ExampleRosterController {
  constructor(@Inject(People) private readonly people: People) {}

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

  @Get('person')
  @Returns(PersonSummary)
  person(@Query({ schema: z.object({ id: z.uuid() }) }) { id }: { id: string }) {
    return this.people.require(id);
  }
}

@Module({ imports: [PeopleModule], controllers: [ExampleRosterController] })
export class ExampleRosterModule {}
