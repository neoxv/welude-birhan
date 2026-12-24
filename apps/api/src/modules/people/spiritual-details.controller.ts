import { Body, Controller, Get, HttpStatus, Inject, Param, Patch } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import {
  RecordedSpiritualDetails,
  SpiritualDetailsChange,
  SpiritualHistory,
} from '@wbssms/shared/editing';
import { z } from 'zod';
import { AllowInSection, CurrentAccess } from '../../platform/access.ts';
import { Refuses, Returns, ReturnsNothing } from '../../platform/contract.ts';
import { People } from './people.ts';
import { SpiritualDetails } from './spiritual-details.ts';

const PersonPath = z.object({ id: z.uuid() });
type PersonPath = z.infer<typeof PersonPath>;

/** For HR alone. No other route says anything about these details. */
@ApiTags('Spiritual details')
@Controller('people/:id/spiritual-details')
export class SpiritualDetailsController {
  constructor(
    @Inject(People) private readonly people: People,
    @Inject(SpiritualDetails) private readonly spiritual: SpiritualDetails,
  ) {}

  /** Shows them. Every view is logged. */
  @AllowInSection('spiritual_details.view')
  @Get()
  @Returns(RecordedSpiritualDetails)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  async show(
    @CurrentAccess() access: Access,
    @Param({ schema: PersonPath }) { id }: PersonPath,
  ): Promise<RecordedSpiritualDetails> {
    await this.people.requireFor(access, 'spiritual_details.view', id);
    await this.spiritual.recordView(id);
    return this.spiritual.of(id);
  }

  /** Changes those that are sent. It needs a reason if something recorded is changed or cleared. */
  @AllowInSection('spiritual_details.edit')
  @Patch()
  @ReturnsNothing()
  @Refuses(HttpStatus.BAD_REQUEST, 'The reason is missing, or a detail cannot be right')
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  @Refuses(HttpStatus.CONFLICT, 'Someone else has changed them since they were read')
  async save(
    @CurrentAccess() access: Access,
    @Param({ schema: PersonPath }) { id }: PersonPath,
    @Body({ schema: SpiritualDetailsChange }) change: SpiritualDetailsChange,
  ): Promise<void> {
    await this.people.requireFor(access, 'spiritual_details.edit', id);
    await this.spiritual.save(id, change);
  }

  /** Shows what they were before. That is a view of them too. */
  @AllowInSection('spiritual_details.view')
  @Get('history')
  @Returns(SpiritualHistory)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  async history(
    @CurrentAccess() access: Access,
    @Param({ schema: PersonPath }) { id }: PersonPath,
  ): Promise<SpiritualHistory> {
    await this.people.requireFor(access, 'spiritual_details.view', id);
    await this.spiritual.recordView(id);
    return { items: await this.spiritual.history(id) };
  }
}
