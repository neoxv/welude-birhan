import {
  Controller,
  Get,
  HttpStatus,
  Inject,
  Module,
  Param,
  Post,
  Query,
  type Type,
} from '@nestjs/common';
import { type Access, inFieldGroup, Permission } from '@wbssms/shared/access';
import { IsoDate } from '@wbssms/shared/calendar';
import { ListItem, ListName, sectionForAge, Thresholds } from '@wbssms/shared/settings';
import { z } from 'zod';
import { AuditTrail, changesBetween } from '../../src/modules/audit/index.ts';
import SettingsModule, * as settings from '../../src/modules/settings/index.ts';
import {
  Allow,
  AllowInSection,
  AnyUser,
  CurrentAccess,
  requireAccess,
} from '../../src/platform/access.ts';
import { ApiError } from '../../src/platform/api-error.ts';
import { Returns } from '../../src/platform/contract.ts';
import { CHILDREN, YOUTH } from './users.ts';

/**
 * Stands for the modules that later tickets add. It uses what the platform gives them, so that each
 * cell of the access table, Section scope and field groups can be tested over HTTP before then.
 */

const Reached = z.object({ sections: z.union([z.literal('all'), z.array(z.uuid())]) });

/** GET /api/example/<permission> for the whole school, and .../in-section for some Sections. */
function routesFor(permission: Permission): Type {
  @Controller(`example/${permission}`)
  class PermissionController {
    @Allow(permission)
    @Get()
    @Returns(Reached)
    wholeSchool() {
      return { sections: 'all' };
    }

    @AllowInSection(permission)
    @Get('in-section')
    @Returns(Reached)
    inSection(@CurrentAccess() access: Access) {
      return { sections: access.sections(permission) };
    }
  }
  return PermissionController;
}

const ExamplePerson = z.object({
  id: z.uuid(),
  name: z.string(),
  phone: inFieldGroup('personal_details', z.string()),
  family: z.array(
    z.object({ name: z.string(), phone: inFieldGroup('personal_details', z.string()) }),
  ),
  spiritual: inFieldGroup('spiritual_details', z.object({ confessor: z.string() })),
});

const people = [
  { id: '7a000000-0000-4000-8000-000000000001', name: 'Hana', sectionId: CHILDREN },
  { id: '7a000000-0000-4000-8000-000000000002', name: 'Yonas', sectionId: YOUTH },
  { id: '7a000000-0000-4000-8000-000000000003', name: 'Marta', sectionId: null },
].map((person) => ({
  ...person,
  phone: '+251900000000',
  family: [{ name: 'Sara', phone: '+251900000001', sectionId: person.sectionId }],
  spiritual: { confessor: 'Abba Example' },
}));
export const [HANA, YONAS, MARTA] = people as [Example, Example, Example];
type Example = (typeof people)[number];

@Controller('example-people')
class ExamplePeopleController {
  constructor(@Inject(AuditTrail) private readonly audit: AuditTrail) {}

  @AllowInSection('basic_details.view')
  @Get()
  @Returns(z.object({ items: z.array(ExamplePerson) }))
  list(@CurrentAccess() access: Access) {
    return { items: people.filter((person) => access.may('basic_details.view', person)) };
  }

  @AllowInSection('basic_details.view')
  @Get(':id')
  @Returns(ExamplePerson.nullable())
  async show(
    @CurrentAccess() access: Access,
    @Param({ schema: z.object({ id: z.uuid() }) }) { id }: { id: string },
  ) {
    const person = people.find((candidate) => candidate.id === id);
    if (!person) return null;
    requireAccess(access, 'basic_details.view', { ...person, personId: id });
    if (access.may('spiritual_details.view', person)) {
      await this.audit.recordEvent({
        action: 'example.spiritual_details_viewed',
        recordType: 'example.person',
        recordId: id,
        personId: id,
      });
    }
    return person;
  }

  /** Forgets both the Section and the transaction, as a careless module would. */
  @Allow('basic_details.view')
  @Get('mistakes/no-section')
  @Returns(ExamplePerson)
  withoutSection() {
    return { ...HANA, sectionId: undefined };
  }

  @Allow('basic_details.edit')
  @Post('mistakes/no-transaction')
  @Returns(z.object({}), HttpStatus.CREATED)
  async withoutTransaction() {
    await this.audit.recordChange({
      action: 'example.person_changed',
      recordType: 'example.person',
      recordId: HANA.id,
      changes: changesBetween({ name: 'Hana' }, { name: 'Hanna' }, { sensitive: 'all' }),
    });
    return {};
  }

  @Get('mistakes/no-access-stated')
  open() {
    throw new ApiError(HttpStatus.OK, 'example.reached', 'Nobody may get here');
  }
}

const AgeOnDay = z.object({ age: z.coerce.number(), day: IsoDate });
const ChosenItem = z.object({ list: ListName, id: z.uuid(), before: z.uuid().optional() });

/** Uses the settings the way that a form, an import or a Session does. */
@AnyUser()
@Controller('example-settings')
class ExampleSettingsController {
  constructor(
    @Inject(settings.Sections) private readonly sections: settings.Sections,
    @Inject(settings.Lists) private readonly lists: settings.Lists,
    @Inject(settings.Thresholds) private readonly thresholds: settings.Thresholds,
  ) {}

  @Get('section')
  @Returns(z.object({ name: z.string().nullable(), letter: z.string().nullable() }))
  async section(@Query({ schema: AgeOnDay }) { age, day }: z.infer<typeof AgeOnDay>) {
    const section = sectionForAge(await this.sections.on(day), age);
    return { name: section?.name ?? null, letter: section?.letter ?? null };
  }

  @Get('item')
  @Returns(ListItem)
  item(@Query({ schema: ChosenItem }) { list, id, before }: z.infer<typeof ChosenItem>) {
    return this.lists.require(list, id, before);
  }

  @Get('thresholds')
  @Returns(Thresholds)
  current() {
    return this.thresholds.current();
  }
}

@Module({
  imports: [SettingsModule],
  controllers: [
    ...Permission.options.map(routesFor),
    ExamplePeopleController,
    ExampleSettingsController,
  ],
})
export class ExampleModule {}
