import { Module } from '@nestjs/common';
import PeopleModule from '../people/index.ts';
import SettingsModule from '../settings/index.ts';
import { CardCodes } from './card-codes.ts';
import { CardMerge } from './card-merge.ts';
import { CardsController } from './cards.controller.ts';
import { Cards } from './cards.ts';

@Module({
  imports: [PeopleModule, SettingsModule],
  controllers: [CardsController],
  providers: [CardCodes, Cards, CardMerge],
  exports: [CardCodes, CardMerge],
})
export class CardsModule {}
