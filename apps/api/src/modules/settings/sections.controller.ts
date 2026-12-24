import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsoDate } from '@wbssms/shared/calendar';
import {
  AgeBandSet,
  AgeBandSets,
  NewAgeBandSet,
  Section,
  SectionChange,
  Sections as SectionList,
} from '@wbssms/shared/settings';
import { z } from 'zod';
import { Allow, AnyUser } from '../../platform/access.ts';
import { Clock } from '../../platform/clock.ts';
import { Refuses, Returns, ReturnsNothing } from '../../platform/contract.ts';
import { Sections } from './sections.ts';

const SectionPath = z.object({ id: z.uuid() });
const AgeBandPath = z.object({ startsOn: IsoDate });

@ApiTags('Settings')
@Controller('sections')
export class SectionsController {
  constructor(
    @Inject(Sections) private readonly sections: Sections,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  /** Lists the Sections with the ages that fit them today. */
  @AnyUser()
  @Get()
  @Returns(SectionList)
  async list() {
    return { items: await this.sections.on(this.clock.today()) };
  }

  /** Lists the past, present and planned age bands. */
  @Allow('settings.manage')
  @Get('age-bands')
  @Returns(AgeBandSets)
  async ageBands() {
    return { items: await this.sections.ageBandSets() };
  }

  /** Gives every Section new ages from today or a later day on. */
  @Allow('settings.manage')
  @Post('age-bands')
  @Returns(AgeBandSet, HttpStatus.CREATED)
  @Refuses(HttpStatus.BAD_REQUEST, 'The bands overlap, leave a gap or start in the past')
  @Refuses(HttpStatus.CONFLICT, 'Other age bands already start on this day')
  planAgeBands(@Body({ schema: NewAgeBandSet }) set: NewAgeBandSet) {
    return this.sections.planAgeBands(set);
  }

  /** Withdraws age bands that have not been used before today. */
  @Allow('settings.manage')
  @Delete('age-bands/:startsOn')
  @ReturnsNothing()
  @Refuses(HttpStatus.NOT_FOUND, 'No age bands start on this day')
  @Refuses(HttpStatus.CONFLICT, 'The age bands have already been used')
  withdrawAgeBands(@Param({ schema: AgeBandPath }) { startsOn }: z.infer<typeof AgeBandPath>) {
    return this.sections.withdrawAgeBands(startsOn);
  }

  /** Changes the name or the letter of a Section. The letter counts for future Member Numbers. */
  @Allow('settings.manage')
  @Patch(':id')
  @Returns(Section)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such Section')
  @Refuses(HttpStatus.CONFLICT, 'Another Section has this name or letter')
  change(
    @Param({ schema: SectionPath }) { id }: z.infer<typeof SectionPath>,
    @Body({ schema: SectionChange }) changes: SectionChange,
  ) {
    return this.sections.change(id, changes);
  }
}
