import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type ListItem,
  type ListItemChange,
  ListName,
  type NewListItem,
} from '@wbssms/shared/settings';
import { and, asc, eq, inArray, max } from 'drizzle-orm';
import { ApiError } from '../../platform/api-error.ts';
import { Database } from '../../platform/database/database.ts';
import { violates } from '../../platform/database/violation.ts';
import { AuditTrail, changesBetween, RecordNames } from '../audit/index.ts';
import { listItem } from './tables.ts';

/** The lists that forms offer to choose from. Records store the identifier of an item. */
@Injectable()
export class Lists {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(RecordNames) names: RecordNames,
  ) {
    names.register('settings.list_item', { namesOf: (ids) => this.#namesOf(ids) });
  }

  /** Every list with its items in order, including the retired ones, which past records name. */
  async all(): Promise<Record<ListName, ListItem[]>> {
    const lists = Object.fromEntries(
      ListName.options.map((list) => [list, [] as ListItem[]]),
    ) as Record<ListName, ListItem[]>;
    const rows = await this.database.connection
      .select({ list: listItem.list, item: itemColumns })
      .from(listItem)
      .orderBy(asc(listItem.position), asc(listItem.name));
    for (const { list, item } of rows) lists[list].push(item);
    return lists;
  }

  /**
   * The item that a form has chosen from the list. Refuses the request if there is none, or if it is
   * retired, unless the record had it already: say so with `before`.
   */
  async require(list: ListName, id: string, before?: string | null): Promise<ListItem> {
    const [found] = await this.database.connection
      .select(itemColumns)
      .from(listItem)
      .where(and(eq(listItem.list, list), eq(listItem.id, id)));
    if (!found || (found.retired && id !== before)) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'settings.item_not_offered',
        `The list ${list} does not offer this item`,
      );
    }
    return found;
  }

  async add(list: ListName, { name }: NewListItem): Promise<ListItem> {
    const id = randomUUID();
    return this.database.transaction(async () => {
      const [last] = await this.database.connection
        .select({ position: max(listItem.position) })
        .from(listItem)
        .where(eq(listItem.list, list));
      const [added] = await refuseTakenName(
        this.database.connection
          .insert(listItem)
          .values({ id, list, name, position: (last?.position ?? 0) + 1 })
          .returning(itemColumns),
      );
      await this.audit.recordChange({
        action: 'settings.item_added',
        recordType: 'settings.list_item',
        recordId: id,
        changes: changesBetween(null, { list, name }, { sensitive: [] }),
      });
      return added!;
    });
  }

  async change(list: ListName, id: string, changes: ListItemChange): Promise<ListItem> {
    return this.database.transaction(async () => {
      const [before] = await this.database.connection
        .select(itemColumns)
        .from(listItem)
        .where(and(eq(listItem.list, list), eq(listItem.id, id)))
        .for('update');
      if (!before) {
        throw new ApiError(
          HttpStatus.NOT_FOUND,
          'settings.item_not_found',
          'The list has no such item',
        );
      }
      const after = { ...before, ...changes };
      if (after.fixed && after.retired) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          'settings.item_fixed',
          'A rule depends on this item, so it cannot be retired',
        );
      }
      const changed = changesBetween(before, after, { sensitive: [] });
      if (Object.keys(changed).length > 0) {
        await refuseTakenName(
          this.database.connection
            .update(listItem)
            .set({ name: after.name, retired: after.retired })
            .where(eq(listItem.id, id)),
        );
        await this.audit.recordChange({
          action: 'settings.item_changed',
          recordType: 'settings.list_item',
          recordId: id,
          changes: changed,
        });
      }
      return after;
    });
  }

  async #namesOf(ids: string[]): Promise<Map<string, string>> {
    const found = await this.database.connection
      .select({ id: listItem.id, name: listItem.name })
      .from(listItem)
      .where(inArray(listItem.id, ids));
    return new Map(found.map(({ id, name }) => [id, name]));
  }
}

const itemColumns = {
  id: listItem.id,
  code: listItem.code,
  name: listItem.name,
  retired: listItem.retired,
  fixed: listItem.fixed,
} satisfies Record<keyof ListItem, unknown>;

async function refuseTakenName<T>(change: PromiseLike<T>): Promise<T> {
  try {
    return await change;
  } catch (error) {
    if (!violates(error, 'list_item_name_unique')) throw error;
    throw new ApiError(HttpStatus.CONFLICT, 'settings.name_taken', 'The name is taken');
  }
}
