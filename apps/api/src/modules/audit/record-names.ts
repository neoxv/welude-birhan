import { Injectable } from '@nestjs/common';

export const PERSON = 'people.person';

/** How the owner of a kind of record names it in the audit log. */
export interface RecordNaming {
  /** The names by id. Leave out what has none. Never a person's name, only their Member Number. */
  namesOf: (ids: string[]) => Promise<Map<string, string>>;
  /** The id of the record with this name, if a search by name should find it. */
  idOf?: (name: string) => Promise<string | undefined>;
  /** Every id under which this record is in the log, if there can be several. */
  everyIdOf?: (id: string) => Promise<string[]>;
}

/**
 * What the audit log calls the records in its entries. It stores only ids, and every module depends
 * on it, so it cannot ask them: each module registers the kinds of record it owns.
 */
@Injectable()
export class RecordNames {
  readonly #namings = new Map<string, RecordNaming>();

  /** Call it in a constructor. For `people.person`, the name is the Member Number. */
  register(recordType: string, naming: RecordNaming): void {
    if (this.#namings.has(recordType)) throw new Error(`${recordType} is registered twice`);
    this.#namings.set(recordType, naming);
  }

  /** The names of whatever these ids belong to, for ids whose kind of record is not known. */
  async namesOf(ids: string[]): Promise<Record<string, string>> {
    const names: Record<string, string> = {};
    if (ids.length === 0) return names;
    for (const { namesOf } of this.#namings.values()) {
      Object.assign(names, Object.fromEntries(await namesOf(ids)));
    }
    return names;
  }

  async idOf(recordType: string, name: string): Promise<string | undefined> {
    return this.#namings.get(recordType)?.idOf?.(name);
  }

  /** Every id of the same record. An entry keeps the one that was right when it was written. */
  async everyIdOf(recordType: string, id: string): Promise<string[]> {
    return (await this.#namings.get(recordType)?.everyIdOf?.(id)) ?? [id];
  }

  /** Looks up the names of many records, with one question for each kind. */
  async find(records: readonly { type: string; id: string }[]) {
    const idsByType = new Map<string, Set<string>>();
    for (const { type, id } of records) {
      if (!this.#namings.has(type)) continue;
      idsByType.set(type, (idsByType.get(type) ?? new Set()).add(id));
    }
    const names = new Map<string, Map<string, string>>();
    for (const [type, ids] of idsByType) {
      names.set(type, await this.#namings.get(type)!.namesOf([...ids]));
    }
    return (type: string, id: string): string | null => names.get(type)?.get(id) ?? null;
  }
}
