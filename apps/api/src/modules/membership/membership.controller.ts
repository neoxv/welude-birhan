import { Body, Controller, Get, HttpStatus, Inject, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import {
  Form,
  FormAccepted,
  MembershipOfPerson,
  NewMember,
  RegisteredMember,
} from '@wbssms/shared/membership';
import { isMinor } from '@wbssms/shared/people';
import { z } from 'zod';
import { AllowInSection, CurrentAccess, requireAccess } from '../../platform/access.ts';
import { Clock } from '../../platform/clock.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { Database } from '../../platform/database/database.ts';
import { AuditTrail } from '../audit/index.ts';
import { People, Registration } from '../people/index.ts';
import { Memberships } from './memberships.ts';

const PersonPath = z.object({ id: z.uuid() });

@ApiTags('Membership')
@Controller()
export class MembershipController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(People) private readonly people: People,
    @Inject(Registration) private readonly registration: Registration,
    @Inject(Memberships) private readonly memberships: Memberships,
  ) {}

  /** Registers a newcomer who files a Form at once, and so is a Member from the first day. */
  @AllowInSection('people.register')
  @Post('members')
  @Returns(RegisteredMember, HttpStatus.CREATED)
  @Refuses(HttpStatus.BAD_REQUEST, 'A requirement is missing, or the Form is not for this age')
  @Refuses(HttpStatus.CONFLICT, 'There are no more Member Numbers for this Section and year')
  register(
    @Body({ schema: NewMember }) { form, ...newcomer }: NewMember,
    @CurrentAccess() access: Access,
  ): Promise<RegisteredMember> {
    return this.database.transaction(async () => {
      const { id } = await this.registration.registerLearner(newcomer, access);
      return { id, ...(await this.memberships.file(id, form, access)) };
    });
  }

  /** Files a Form for someone on record: a Learner, or a Member who becomes Regular. */
  @AllowInSection('people.register')
  @Post('people/:id/forms')
  @Returns(FormAccepted, HttpStatus.CREATED)
  @Refuses(HttpStatus.BAD_REQUEST, 'A requirement is missing, or the Form is not for this age')
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  @Refuses(HttpStatus.CONFLICT, 'The person cannot file this Form, or no numbers are left')
  file(
    @Param({ schema: PersonPath }) { id }: z.infer<typeof PersonPath>,
    @Body({ schema: Form }) form: Form,
    @CurrentAccess() access: Access,
  ): Promise<FormAccepted> {
    return this.memberships.file(id, form, access);
  }

  /** Shows someone's Membership and the Forms they may file. */
  @AllowInSection('basic_details.view')
  @Get('people/:id/membership')
  @Returns(MembershipOfPerson)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  async show(
    @Param({ schema: PersonPath }) { id }: z.infer<typeof PersonPath>,
    @CurrentAccess() access: Access,
  ) {
    const person = await this.people.require(id);
    const { sectionId } = person;
    requireAccess(access, 'basic_details.view', { sectionId, personId: id });
    const membership = await this.memberships.of(id);
    // The Forms are personal details.
    if (
      membership &&
      access.may('personal_details.view', person) &&
      isMinor(person.birthDate, this.clock.today())
    ) {
      await this.audit.recordEvent({
        action: 'people.child_details_viewed',
        recordType: 'people.person',
        recordId: id,
        personId: id,
      });
    }
    return {
      membership: membership && { ...membership, sectionId },
      canFile: access.may('people.register', person) ? this.memberships.formsFor(person) : [],
    };
  }
}
