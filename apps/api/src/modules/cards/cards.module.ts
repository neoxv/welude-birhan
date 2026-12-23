import { Module } from '@nestjs/common';
import PeopleModule from '../people/index.ts';
import SettingsModule from '../settings/index.ts';
import { CardCodes } from './card-codes.ts';
import { CardsController } from './cards.controller.ts';
import { Cards } from './cards.ts';

@Module({
  imports: [PeopleModule, SettingsModule],
  controllers: [CardsController],
  providers: [CardCodes, Cards],
  exports: [CardCodes],
})
export class CardsModule {}
