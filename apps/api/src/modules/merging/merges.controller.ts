import { Body, Controller, Get, HttpStatus, Inject, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Access } from '@wbssms/shared/access';
import {
  DuplicatePairs,
  HrHeadAnswer,
  Merge,
  MergeComparison,
  Merged,
  Pair,
} from '@wbssms/shared/merging';
import { AllowInSection, CurrentAccess, CurrentUser, type User } from '../../platform/access.ts';
import { Refuses, Returns, ReturnsNothing } from '../../platform/contract.ts';
import { comparing, Merges } from './merges.ts';

@ApiTags('Duplicates')
@Controller()
export class MergesController {
  constructor(@Inject(Merges) private readonly merges: Merges) {}

  /**
   * Lists people on record who may be the same. A Records Officer gets those whom they may join, and
   * an HR Head those about whom one of them has to decide first.
   */
  @AllowInSection(...comparing)
  @Get('duplicate-pairs')
  @Returns(DuplicatePairs)
  list(@CurrentAccess() access: Access): Promise<DuplicatePairs> {
    return this.merges.pairs(access);
  }

  /** Shows any two people side by side, and what follows by itself if their records are joined. */
  @AllowInSection(...comparing)
  @Get('duplicate-pairs/comparison')
  @Returns(MergeComparison)
  @Refuses(HttpStatus.NOT_FOUND, 'One of them is not on record')
  @Refuses(HttpStatus.CONFLICT, 'One of the records has been joined with another one')
  compare(
    @Query({ schema: Pair }) pair: Pair,
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
  ): Promise<MergeComparison> {
    return this.merges.compare(pair, { user, access });
  }

  /** Remembers that two people on record are not the same, so that they are not listed again. */
  @AllowInSection('duplicates.resolve')
  @Post('duplicate-pairs/not-duplicate')
  @ReturnsNothing()
  @Refuses(HttpStatus.NOT_FOUND, 'One of them is not on record')
  async notDuplicate(
    @Body({ schema: Pair }) pair: Pair,
    @CurrentAccess() access: Access,
  ): Promise<void> {
    await this.merges.decideNotDuplicate(pair, access);
  }

  /**
   * Puts a pair into the list of the HR Heads that is not there by itself, so that one of them decides
   * what has to be decided before the two can be joined.
   */
  @AllowInSection('duplicates.resolve')
  @Post('duplicate-pairs/hr-head-request')
  @ReturnsNothing()
  @Refuses(HttpStatus.NOT_FOUND, 'One of them is not on record')
  @Refuses(HttpStatus.CONFLICT, 'There is nothing to decide, or they are family of each other')
  async askHrHead(
    @Body({ schema: Pair }) pair: Pair,
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
  ): Promise<void> {
    await this.merges.askHrHead(pair, { user, access });
  }

  /**
   * Records that an HR Head who is neither of the two agrees that their records can be joined, and
   * whose Category and Status are right if the two Memberships do not agree. It holds until one of
   * them changes.
   */
  @AllowInSection('decisions.record')
  @Post('duplicate-pairs/answer')
  @ReturnsNothing()
  @Refuses(HttpStatus.NOT_FOUND, 'One of them is not on record')
  @Refuses(
    HttpStatus.CONFLICT,
    'There is nothing to decide, or they have changed since they were compared',
  )
  async answer(
    @Body({ schema: HrHeadAnswer }) answer: HrHeadAnswer,
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
  ): Promise<void> {
    await this.merges.answer(answer, { user, access });
  }

  /**
   * Joins two records of one person: everything about the one is from then on about the other. It
   * cannot be undone. Nothing is deleted, and nothing changes if it is refused.
   */
  @AllowInSection('duplicates.resolve')
  @Post('merges')
  @Returns(Merged)
  @Refuses(HttpStatus.BAD_REQUEST, 'A choice is missing, or someone would lack what they need')
  @Refuses(HttpStatus.NOT_FOUND, 'One of them is not on record')
  @Refuses(HttpStatus.CONFLICT, 'They cannot be joined yet, or have changed since')
  async merge(
    @Body({ schema: Merge }) answers: Merge,
    @CurrentUser() user: User,
    @CurrentAccess() access: Access,
  ): Promise<Merged> {
    await this.merges.merge(answers, { user, access });
    return { id: answers.keptId };
  }
}
