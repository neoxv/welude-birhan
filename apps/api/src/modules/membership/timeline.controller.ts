import { Controller, Get, HttpStatus, Inject, Param } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import { Timeline } from '@wbssms/shared/decisions';
import { z } from 'zod';
import { AllowInSection, CurrentAccess } from '../../platform/access.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { AuditTrail } from '../audit/index.ts';
import { Departures, People } from '../people/index.ts';
import { Corrections } from './corrections.ts';
import { Timelines } from './timelines.ts';

const PersonPath = z.object({ id: z.uuid() });

@ApiTags('Membership')
@Controller('people/:id/timeline')
export class TimelineController {
  constructor(
    @Inject(People) private readonly people: People,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(Timelines) private readonly timelines: Timelines,
    @Inject(Corrections) private readonly corrections: Corrections,
    @Inject(Departures) private readonly departures: Departures,
  ) {}

  /**
   * Shows how someone's Status, Category and Section went on. Why they changed is only for those who
   * may see the details of decisions, and so is a change that was replaced before it began or that
   * is still to come, what was put right, and when they left as a Learner. A view of such details is
   * logged.
   */
  @AllowInSection('basic_details.view')
  @Get()
  @Returns(Timeline)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  async show(
    @Param({ schema: PersonPath }) { id }: z.infer<typeof PersonPath>,
    @CurrentAccess() access: Access,
  ) {
    const person = await this.people.requireFor(access, 'basic_details.view', id);
    const seesDetails = access.may('decision_details.view', person);
    const all = await this.timelines.of(id, { withPlans: seesDetails });
    const corrections = seesDetails ? await this.corrections.of(id) : [];
    const departures = seesDetails ? await this.departures.history(id) : [];
    const isDecided = seesDetails && all.some(({ decision }) => decision);
    if (corrections.length > 0 || departures.length > 0 || isDecided) {
      await this.audit.recordEvent({
        action: 'membership.decision_details_viewed',
        recordType: 'people.person',
        recordId: id,
        personId: id,
      });
    }
    const { sectionId } = person;
    const items = all
      .filter(({ isReplaced }) => seesDetails || !isReplaced)
      .map((item) => ({ ...item, sectionId }));
    return { items, corrections, departures, sectionId };
  }
}
