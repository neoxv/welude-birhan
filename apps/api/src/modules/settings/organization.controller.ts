import { Body, Controller, Get, HttpStatus, Inject, Param, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { NewUnit, Unit, UnitChange, Units } from '@wbssms/shared/settings';
import { z } from 'zod';
import { Allow } from '../../platform/access.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { Organization } from './organization.ts';

const UnitPath = z.object({ id: z.uuid() });

@ApiTags('Settings')
@Allow('settings.manage')
@Controller('organization/units')
export class OrganizationController {
  constructor(@Inject(Organization) private readonly organization: Organization) {}

  /** Lists every unit of the organization with the unit it belongs to. */
  @Get()
  @Returns(Units)
  async list() {
    return { items: await this.organization.units() };
  }

  /** Adds a unit. */
  @Post()
  @Returns(Unit, HttpStatus.CREATED)
  @Refuses(HttpStatus.BAD_REQUEST, 'The dates are reversed, or there is no such unit to belong to')
  add(@Body({ schema: NewUnit }) unit: NewUnit) {
    return this.organization.add(unit);
  }

  /** Renames a unit, moves it or sets when it is active. */
  @Patch(':id')
  @Returns(Unit)
  @Refuses(HttpStatus.BAD_REQUEST, 'The dates are reversed, or the unit cannot belong there')
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such unit')
  change(
    @Param({ schema: UnitPath }) { id }: z.infer<typeof UnitPath>,
    @Body({ schema: UnitChange }) changes: UnitChange,
  ) {
    return this.organization.change(id, changes);
  }
}
