import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access, Permission } from '@wbssms/shared/access';
import {
  Family as FamilyAnswer,
  GivenConsent,
  NewFamilyTie,
  Relatives,
  RelativesSearch,
} from '@wbssms/shared/family';
import { z } from 'zod';
import { AllowInSection, CurrentAccess } from '../../platform/access.ts';
import { Refuses, Returns, ReturnsNothing } from '../../platform/contract.ts';
import { Family } from './family.ts';
import { People } from './people.ts';

const PersonPath = z.object({ id: z.uuid() });
const TiePath = PersonPath.extend({ tieId: z.uuid() });

@ApiTags('Family')
@Controller()
export class FamilyController {
  constructor(
    @Inject(Family) private readonly family: Family,
    @Inject(People) private readonly people: People,
  ) {}

  /**
   * Finds people on record by name, to choose a relative from. Only those the user may see. It is a
   * POST so that no name is in an address.
   */
  @AllowInSection('personal_details.edit')
  @Post('relatives/search')
  @Returns(Relatives)
  candidates(
    @CurrentAccess() access: Access,
    @Body({ schema: RelativesSearch }) { name }: RelativesSearch,
  ): Promise<Relatives> {
    return this.family.candidates(name, access);
  }

  /** Shows someone's family. A view of the guardian of a child is logged. */
  @AllowInSection('personal_details.view')
  @Get('people/:id/family')
  @Returns(FamilyAnswer)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  async show(
    @CurrentAccess() access: Access,
    @Param({ schema: PersonPath }) { id }: z.infer<typeof PersonPath>,
  ): Promise<FamilyAnswer> {
    await this.#require(access, 'personal_details.view', id);
    await this.family.recordGuardianView(id, 'with family');
    return this.family.of(id, access);
  }

  /** Connects a relative, who is on record already or new. */
  @AllowInSection('personal_details.edit')
  @Post('people/:id/family')
  @ReturnsNothing()
  @Refuses(HttpStatus.BAD_REQUEST, 'The relative cannot be this to the person')
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  @Refuses(HttpStatus.CONFLICT, 'The two are related already, or a duplicate is undecided')
  async add(
    @CurrentAccess() access: Access,
    @Param({ schema: PersonPath }) { id }: z.infer<typeof PersonPath>,
    @Body({ schema: NewFamilyTie }) tie: NewFamilyTie,
  ): Promise<void> {
    await this.#require(access, 'personal_details.edit', id);
    await this.family.add(id, tie, access);
  }

  /** Makes a relative the primary guardian, in place of the present one. */
  @AllowInSection('personal_details.edit')
  @Put('people/:id/family/:tieId/primary-guardian')
  @ReturnsNothing()
  @Refuses(HttpStatus.BAD_REQUEST, 'The relative is under 18')
  @Refuses(HttpStatus.NOT_FOUND, 'The person has no such relative')
  async makePrimaryGuardian(
    @CurrentAccess() access: Access,
    @Param({ schema: TiePath }) { id, tieId }: z.infer<typeof TiePath>,
  ): Promise<void> {
    await this.#require(access, 'personal_details.edit', id);
    await this.family.makePrimaryGuardian(id, tieId);
  }

  /** Ends the connection to a relative. Someone under 18 keeps a primary guardian. */
  @AllowInSection('personal_details.edit')
  @Delete('people/:id/family/:tieId')
  @ReturnsNothing()
  @Refuses(HttpStatus.BAD_REQUEST, 'The person needs this guardian')
  @Refuses(HttpStatus.NOT_FOUND, 'The person has no such relative')
  async remove(
    @CurrentAccess() access: Access,
    @Param({ schema: TiePath }) { id, tieId }: z.infer<typeof TiePath>,
  ): Promise<void> {
    await this.#require(access, 'personal_details.edit', id);
    await this.family.remove(id, tieId);
  }

  /** Records that a parent or guardian gave consent, when and how. */
  @AllowInSection('personal_details.edit')
  @Post('people/:id/consents')
  @ReturnsNothing()
  @Refuses(HttpStatus.BAD_REQUEST, 'The relative cannot give consent, or not on that day')
  @Refuses(HttpStatus.NOT_FOUND, 'The person has no such relative')
  async consent(
    @CurrentAccess() access: Access,
    @Param({ schema: PersonPath }) { id }: z.infer<typeof PersonPath>,
    @Body({ schema: GivenConsent }) given: GivenConsent,
  ): Promise<void> {
    await this.#require(access, 'personal_details.edit', id);
    await this.family.consent(id, given);
  }

  async #require(access: Access, permission: Permission, personId: string): Promise<void> {
    await this.people.requireFor(access, permission, personId);
  }
}
