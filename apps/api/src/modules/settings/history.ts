import { Inject, Injectable } from '@nestjs/common';
import { SettingChange, type SettingHistory } from '@wbssms/shared/settings';
import { Clock } from '../../platform/clock.ts';
import { ChangeHistory } from '../audit/index.ts';
import { Lists } from './lists.ts';
import { Organization } from './organization.ts';
import { Sections } from './sections.ts';

const PAGE = 50;

/** Who changed which setting and when, from the audit trail. */
@Injectable()
export class History {
  constructor(
    @Inject(ChangeHistory) private readonly changes: ChangeHistory,
    @Inject(Sections) private readonly sections: Sections,
    @Inject(Organization) private readonly organization: Organization,
    @Inject(Lists) private readonly lists: Lists,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  async page(before?: number): Promise<SettingHistory> {
    const { entries, next } = await this.changes.of(
      [
        'settings.section',
        'settings.unit',
        'settings.list_item',
        'settings.thresholds',
        'settings.member_number_format',
      ],
      { before, limit: PAGE },
    );
    const items = entries.map((entry) =>
      SettingChange.parse({
        ...entry,
        recordedAt: entry.recordedAt.toISOString(),
        username: entry.actorUsername,
        startsOn: entry.details.startsOn ?? null,
      }),
    );
    return { items, names: await this.#namesIn(items), next };
  }

  async #namesIn(items: SettingChange[]): Promise<SettingHistory['names']> {
    const mentioned = new Set<unknown>(
      items.flatMap(({ recordId, changes }) => [
        recordId,
        ...Object.values(changes).flatMap((change) => [change.old, change.new]),
      ]),
    );
    const [sections, units, lists] = [
      await this.sections.on(this.clock.today()),
      await this.organization.units(),
      await this.lists.all(),
    ];
    return Object.fromEntries(
      [
        ...sections.map((section) => ({ texts: 'sections', ...section })),
        ...units.map((unit) => ({ texts: 'units', ...unit })),
        ...Object.entries(lists).flatMap(([list, all]) =>
          all.map((item) => ({ texts: `items.${list}`, ...item })),
        ),
      ]
        .filter(({ id }) => mentioned.has(id))
        .map(({ id, texts, code, name }) => [id, { texts, code, name }]),
    );
  }
}
