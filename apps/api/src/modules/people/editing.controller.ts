import { Body, Controller, Get, HttpStatus, Inject, Param, Patch } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import { DetailsChange, DetailsHistory, DetailsToEdit } from '@wbssms/shared/editing';
import { z } from 'zod';
import { AllowInSection, CurrentAccess } from '../../platform/access.ts';
import { Refuses, Returns, ReturnsNothing } from '../../platform/contract.ts';
import { Editing } from './editing.ts';
import { People, type PersonOnDay } from './people.ts';
import { PersonalViews } from './personal-views.ts';

const PersonPath = z.object({ id: z.uuid() });
type PersonPath = z.infer<typeof PersonPath>;

@ApiTags('People')
@Controller('people/:id')
export class EditingController {
  constructor(
    @Inject(People) private readonly people: People,
    @Inject(Editing) private readonly editing: Editing,
    @Inject(PersonalViews) private readonly views: PersonalViews,
  ) {}

  /** Gives the details for a form that changes them. For a child, that is logged as a view. */
  @AllowInSection('personal_details.edit')
  @Get('details')
  @Returns(DetailsToEdit)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  async open(
    @CurrentAccess() access: Access,
    @Param({ schema: PersonPath }) { id }: PersonPath,
  ): Promise<DetailsToEdit> {
    await this.views.record(await this.#requireEditor(access, id));
    return this.editing.open(id);
  }

  /**
   * Changes the details that are sent and leaves the others as they are. It needs a reason if
   * something that was recorded is changed or cleared.
   */
  @AllowInSection('personal_details.edit')
  @Patch('details')
  @ReturnsNothing()
  @Refuses(HttpStatus.BAD_REQUEST, 'The reason is missing, or a detail cannot be right')
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  @Refuses(
    HttpStatus.CONFLICT,
    'Someone else has changed the details since they were read, or the new age does not fit the Category and is not confirmed',
  )
  async save(
    @CurrentAccess() access: Access,
    @Param({ schema: PersonPath }) { id }: PersonPath,
    @Body({ schema: DetailsChange }) change: DetailsChange,
  ): Promise<void> {
    await this.#requireEditor(access, id);
    await this.editing.save(id, change);
  }

  /** Shows what was changed, of the details that the user may see. Spiritual ones are not among them. */
  @AllowInSection('basic_details.view')
  @Get('history')
  @Returns(DetailsHistory)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  async history(
    @CurrentAccess() access: Access,
    @Param({ schema: PersonPath }) { id }: PersonPath,
  ) {
    const found = await this.people.requireFor(access, 'basic_details.view', id);
    const seesAll = access.may('personal_details.view', found);
    // Without the others, a save of which nothing is left would tell that there was something.
    const items = (await this.editing.history(id)).filter(
      ({ names }) => seesAll || names.length > 0,
    );
    if (seesAll && items.length > 0) await this.views.record(found);
    return { items: items.map((item) => ({ ...item, sectionId: found.sectionId })) };
  }

  /** The names are basic details and the rest personal ones. Whoever may edit does so with both. */
  async #requireEditor(access: Access, id: string): Promise<PersonOnDay> {
    await this.people.requireFor(access, 'basic_details.edit', id);
    return this.people.requireFor(access, 'personal_details.edit', id);
  }
}
