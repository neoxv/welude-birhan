import { Body, Controller, Get, Inject, Module, Post } from '@nestjs/common';
import { z } from 'zod';
import PeopleModule, {
  Duplicates,
  Registration,
  type Someone,
} from '../../src/modules/people/index.ts';
import { AnyUser, CurrentAccess } from '../../src/platform/access.ts';
import { Returns } from '../../src/platform/contract.ts';
import { Database } from '../../src/platform/database/database.ts';
import type { Access } from '@wbssms/shared/access';
import { DuplicateReason } from '@wbssms/shared/duplicates';
import { Names, NewPerson } from '@wbssms/shared/people';

const Rows = z.object({ rows: z.array(Names.extend({ phones: z.array(z.string()) })) });
const Found = z.object({
  items: z.array(z.object({ row: z.int(), matches: z.array(z.string()) })),
});
const Pairs = z.object({
  items: z.array(z.object({ ids: z.array(z.uuid()), reasons: z.array(DuplicateReason) })),
});
const Many = z.object({ count: z.int() });
const People = z.object({ people: z.array(NewPerson) });
const Ids = z.object({ items: z.array(z.uuid()) });

/** Uses duplicates the way that an import and the list of duplicates do. */
@AnyUser()
@Controller('example-duplicates')
class ExampleDuplicatesController {
  constructor(
    @Inject(Duplicates) private readonly duplicates: Duplicates,
    @Inject(Registration) private readonly registration: Registration,
    @Inject(Database) private readonly database: Database,
  ) {}

  /** Compares each row with the register and with the rows before it. */
  @Post('check')
  @Returns(Found)
  check(@Body({ schema: Rows }) { rows }: z.infer<typeof Rows>) {
    return this.#compare(rows);
  }

  /** The same with rows made here, because so many do not fit into a request. */
  @Post('check-many')
  @Returns(Found)
  checkMany(@Body({ schema: Many }) { count }: z.infer<typeof Many>) {
    return this.#compare(manyRows(count));
  }

  async #compare(rows: z.infer<typeof Rows>['rows']) {
    const known = await this.duplicates.known();
    const items = rows.flatMap((row, index) => {
      const someone: Someone = { ...row, birthDate: null, guardianPhones: [] };
      const matches = known.matchesOf(someone).map(({ id }) => id);
      known.add(`row ${index}`, someone);
      return matches.length > 0 ? [{ row: index, matches }] : [];
    });
    return { items };
  }

  /** Registers all of them in one transaction, or nobody. */
  @Post('commit')
  @Returns(Ids)
  commit(@CurrentAccess() access: Access, @Body({ schema: People }) body: z.infer<typeof People>) {
    return this.database.transaction(async () => {
      const known = await this.duplicates.known();
      const items: string[] = [];
      for (const person of body.people) {
        items.push((await this.registration.registerLearner(person, access, known)).id);
      }
      return { items };
    });
  }

  @Get('pairs')
  @Returns(Pairs)
  async pairs() {
    return { items: await this.duplicates.undecidedPairs() };
  }
}

@Module({ imports: [PeopleModule], controllers: [ExampleDuplicatesController] })
export class ExampleDuplicatesModule {}

const COMMON_NAMES = (
  'Abebe Alemu Almaz Aster Bekele Berhanu Dawit Desta Eden Fikre Genet Getachew Girma Haile Hana ' +
  'Hiwot Kebede Kidist Lemma Marta Mekonnen Meron Meseret Mulugeta Nigussie Rahel Samuel Sara ' +
  'Selam Solomon Tadesse Tamrat Tekle Tesfaye Tewodros Tigist Tsegaye Tsehay Wolde Worku ' +
  'Yohannes Yonas Yosef Zewdu Zenebe Abraham Biniam Daniel Eyob Gebremariam'
).split(' ');

/** Made-up people with names that are common to different degrees, the same in every run. */
export function manyRows(count: number) {
  let state = 1;
  const pick = () => {
    state = (state * 48_271) % 2_147_483_647;
    return COMMON_NAMES[Math.floor((state / 2_147_483_647) ** 1.5 * COMMON_NAMES.length)]!;
  };
  return Array.from({ length: count }, (_, index) => ({
    givenName: pick(),
    fatherName: pick(),
    grandfatherName: pick(),
    phones: [`+2519${String(index).padStart(8, '0')}`],
  }));
}
