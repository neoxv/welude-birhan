import { Body, Controller, HttpStatus, Inject, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import { NewPerson, RegisteredPerson } from '@wbssms/shared/people';
import { AllowInSection, CurrentAccess } from '../../platform/access.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { Registration } from './registration.ts';

@ApiTags('People')
@Controller('people')
export class RegistrationController {
  constructor(@Inject(Registration) private readonly registration: Registration) {}

  /** Registers a newcomer as a Learner, in the Section that fits their age unless one is chosen. */
  @AllowInSection('people.register')
  @Post()
  @Returns(RegisteredPerson, HttpStatus.CREATED)
  @Refuses(HttpStatus.BAD_REQUEST, 'A required detail is missing, or one cannot be right')
  @Refuses(HttpStatus.CONFLICT, 'Someone on record may be the same person, and is undecided')
  register(
    @Body({ schema: NewPerson }) newcomer: NewPerson,
    @CurrentAccess() access: Access,
  ): Promise<RegisteredPerson> {
    return this.registration.registerLearner(newcomer, access);
  }
}
