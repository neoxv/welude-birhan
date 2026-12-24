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
import { z } from 'zod';
import { AllowInSection, CurrentAccess } from '../../platform/access.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { LinkedPeople } from '../identity/index.ts';
import { Duplicates, People, PersonalViews, Registration } from '../people/index.ts';
import { Memberships } from './memberships.ts';

const PersonPath = z.object({ id: z.uuid() });

@ApiTags('Membership')
@Controller()
export class MembershipController {
  constructor(
    @Inject(People) private readonly people: People,
    @Inject(PersonalViews) private readonly views: PersonalViews,
    @Inject(Duplicates) private readonly duplicates: Duplicates,
    @Inject(Registration) private readonly registration: Registration,
    @Inject(Memberships) private readonly memberships: Memberships,
    @Inject(LinkedPeople) private readonly linkedPeople: LinkedPeople,
  ) {}

  /** Registers a newcomer who files a Form at once, and so is a Member from the first day. */
  @AllowInSection('people.register')
  @Post('members')
  @Returns(RegisteredMember, HttpStatus.CREATED)
  @Refuses(HttpStatus.BAD_REQUEST, 'A requirement is missing, or the Form is not for this age')
  @Refuses(HttpStatus.CONFLICT, 'Someone on record may be the same person, or no numbers are left')
  register(
    @Body({ schema: NewMember }) { form: filed, ...newcomer }: NewMember,
    @CurrentAccess() access: Access,
  ): Promise<RegisteredMember> {
    const { filedOn, ...form } = filed;
    return this.duplicates.recording(async () => {
      const { id } = await this.registration.registerLearner(newcomer, access);
      const { memberNumber } = await this.memberships.file(id, form, access, {
        ...{ filedOn, path: 'form.' },
      });
      return { id, memberNumber };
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
    @Body({ schema: Form }) { filedOn, ...form }: Form,
    @CurrentAccess() access: Access,
  ): Promise<FormAccepted> {
    return this.memberships.file(id, form, access, { filedOn });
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
    const person = await this.people.requireFor(access, 'basic_details.view', id);
    const membership = await this.memberships.of(id, {
      withPlans: access.may('decision_details.view', person),
    });
    // The Forms are personal details.
    if (membership && access.may('personal_details.view', person)) await this.views.record(person);
    const isOwn = (await this.linkedPeople.own()).has(id);
    return {
      membership: membership && { ...membership, sectionId: person.sectionId },
      canFile:
        access.may('people.register', person) && !isOwn ? this.memberships.formsFor(person) : [],
      isOwn,
    };
  }
}
