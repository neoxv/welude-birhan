import { Body, Controller, Get, HttpStatus, Inject, Param, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import {
  CardHolders,
  CardHoldersQuery,
  CardOfPerson,
  CodeToCancel,
  PrintCards,
} from '@wbssms/shared/cards';
import { z } from 'zod';
import {
  AllowInSection,
  CurrentAccess,
  CurrentUser,
  requireAccess,
  type User,
} from '../../platform/access.ts';
import {
  fileToSave,
  Refuses,
  Returns,
  ReturnsFile,
  ReturnsNothing,
} from '../../platform/contract.ts';
import { People } from '../people/index.ts';
import { CardCodes } from './card-codes.ts';
import { Cards } from './cards.ts';

const PersonPath = z.object({ id: z.uuid() });
type PersonPath = z.infer<typeof PersonPath>;

@ApiTags('Member Cards')
@AllowInSection('cards.manage')
@Controller()
export class CardsController {
  constructor(
    @Inject(People) private readonly people: People,
    @Inject(Cards) private readonly cards: Cards,
    @Inject(CardCodes) private readonly codes: CardCodes,
  ) {}

  /** Lists everyone in a Section who can have a card, with the state of their code. */
  @Get('cards')
  @Returns(CardHolders)
  list(
    @Query({ schema: CardHoldersQuery }) { sectionId }: CardHoldersQuery,
    @CurrentAccess() access: Access,
  ) {
    requireAccess(access, 'cards.manage', { sectionId });
    return this.cards.holdersIn(sectionId);
  }

  /** Makes a PDF file of cards to print and cut out. Printing again keeps the code of each person. */
  @Post('cards/print')
  @ReturnsFile('application/pdf')
  @Refuses(HttpStatus.NOT_FOUND, 'One of them is not on record')
  @Refuses(HttpStatus.CONFLICT, 'One of them is neither a Learner nor a Member, or has left')
  async print(
    @Body({ schema: PrintCards }) { personIds }: PrintCards,
    @CurrentAccess() access: Access,
    @CurrentUser() user: User,
  ) {
    const file = await this.cards.print(personIds, access, user.preferences.language);
    return fileToSave(file, 'application/pdf', 'member-cards.pdf');
  }

  /** Shows whether someone has a card code that works. */
  @Get('people/:id/card')
  @Returns(CardOfPerson)
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  async show(@Param({ schema: PersonPath }) { id }: PersonPath, @CurrentAccess() access: Access) {
    return this.cards.of(await this.people.requireFor(access, 'cards.manage', id));
  }

  /** Stops the code of a lost card. Their next card gets a new one. */
  @Post('people/:id/card/cancel')
  @ReturnsNothing()
  @Refuses(HttpStatus.NOT_FOUND, 'There is no such person')
  @Refuses(HttpStatus.CONFLICT, 'The code has been cancelled already')
  async cancel(
    @Param({ schema: PersonPath }) { id }: PersonPath,
    @Body({ schema: CodeToCancel }) { codeId }: CodeToCancel,
    @CurrentAccess() access: Access,
  ): Promise<void> {
    await this.people.requireFor(access, 'cards.manage', id);
    await this.codes.cancel(id, codeId);
  }
}
