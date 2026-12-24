import { Body, Controller, HttpStatus, Inject, Module, Post } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import { IsoDate } from '@wbssms/shared/calendar';
import { FormAccepted, FormType } from '@wbssms/shared/membership';
import { z } from 'zod';
import MembershipModule, {
  type FormToFile,
  Memberships,
} from '../../src/modules/membership/index.ts';
import { AllowInSection, CurrentAccess } from '../../src/platform/access.ts';
import { Returns } from '../../src/platform/contract.ts';
import { Database } from '../../src/platform/database/database.ts';

const Rows = z.object({
  rows: z.array(
    z.object({
      personId: z.uuid(),
      joinedOn: IsoDate,
      form: z.looseObject({ type: FormType }),
    }),
  ),
});

/** Files Forms the way that an import does: many in one transaction, with the day of joining. */
@Controller('example-import')
class ExampleImportController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Memberships) private readonly memberships: Memberships,
  ) {}

  @AllowInSection('people.register')
  @Post()
  @Returns(z.object({ items: z.array(FormAccepted) }), HttpStatus.CREATED)
  commit(@Body({ schema: Rows }) { rows }: z.infer<typeof Rows>, @CurrentAccess() access: Access) {
    return this.database.transaction(async () => {
      const items = [];
      for (const { personId, joinedOn, form } of rows) {
        const complete = { oldPaperId: null, clergy: null, ...form } as unknown as FormToFile;
        const filed = { filedOn: joinedOn };
        items.push(await this.memberships.file(personId, complete, access, filed));
      }
      return { items };
    });
  }
}

@Module({ imports: [MembershipModule], controllers: [ExampleImportController] })
export class ExampleImportModule {}
