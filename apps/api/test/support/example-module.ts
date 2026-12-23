import {
  Controller,
  Get,
  HttpStatus,
  Inject,
  Module,
  Param,
  Post,
  type Type,
} from '@nestjs/common';
import { type Access, inFieldGroup, Permission } from '@wbssms/shared/access';
import { z } from 'zod';
import { AuditTrail, changesBetween } from '../../src/modules/audit/index.ts';
import { Allow, AllowInSection, CurrentAccess, requireAccess } from '../../src/platform/access.ts';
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

@Module({ controllers: [...Permission.options.map(routesFor), ExamplePeopleController] })
export class ExampleModule {}
