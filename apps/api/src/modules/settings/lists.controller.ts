import { Body, Controller, Get, HttpStatus, Inject, Param, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  ListItem,
  ListItemChange,
  ListName,
  Lists as AllLists,
  NewListItem,
} from '@wbssms/shared/settings';
import { z } from 'zod';
import { Allow, AnyUser } from '../../platform/access.ts';
import { Refuses, Returns } from '../../platform/contract.ts';
import { Lists } from './lists.ts';

const ListPath = z.object({ list: ListName });
const ItemPath = z.object({ list: ListName, id: z.uuid() });

@ApiTags('Settings')
@Controller('lists')
export class ListsController {
  constructor(@Inject(Lists) private readonly lists: Lists) {}

  /** Shows every list with all its items, including the retired ones. */
  @AnyUser()
  @Get()
  @Returns(AllLists)
  async all() {
    return { lists: await this.lists.all() };
  }

  /** Adds an item to the end of a list. */
  @Allow('settings.manage')
  @Post(':list/items')
  @Returns(ListItem, HttpStatus.CREATED)
  @Refuses(HttpStatus.CONFLICT, 'The list already has this name')
  add(
    @Param({ schema: ListPath }) { list }: z.infer<typeof ListPath>,
    @Body({ schema: NewListItem }) item: NewListItem,
  ) {
    return this.lists.add(list, item);
  }

  /** Renames an item, retires it or brings it back. */
  @Allow('settings.manage')
  @Patch(':list/items/:id')
  @Returns(ListItem)
  @Refuses(HttpStatus.NOT_FOUND, 'The list has no such item')
  @Refuses(HttpStatus.CONFLICT, 'The list already has this name, or a rule depends on the item')
  change(
    @Param({ schema: ItemPath }) { list, id }: z.infer<typeof ItemPath>,
    @Body({ schema: ListItemChange }) changes: ListItemChange,
  ) {
    return this.lists.change(list, id, changes);
  }
}
