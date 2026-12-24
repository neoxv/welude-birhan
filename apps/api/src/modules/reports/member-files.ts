import { Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import { ageOn, type IsoDate, type ReadText } from '@wbssms/shared/calendar';
import type { PeopleSearch } from '@wbssms/shared/people-search';
import type {
  Counts,
  MemberListFile,
  MemberSummary,
  MemberSummaryFile,
  SchoolTotalsFile,
} from '@wbssms/shared/reports';
import { nameOf } from '@wbssms/shared/settings';
import type { User } from '../../platform/access.ts';
import { Clock } from '../../platform/clock.ts';
import { PeopleFinder, type PersonalInList, type PersonOnDay } from '../people/index.ts';
import { Lists, Sections } from '../settings/index.ts';
import { MemberReports, REPORTED } from './member-reports.ts';
import {
  type Cell,
  type Column,
  type CountTable,
  type ReportContent,
  shownPhone,
  type Writer,
} from './report-content.ts';
import { ReportFiles } from './report-files.ts';

type SectionNames = (id: string | null) => string;

/** The reports about Learners and Members as files. */
@Injectable()
export class MemberFiles {
  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(PeopleFinder) private readonly finder: PeopleFinder,
    @Inject(Sections) private readonly sections: Sections,
    @Inject(Lists) private readonly lists: Lists,
    @Inject(MemberReports) private readonly reports: MemberReports,
    @Inject(ReportFiles) private readonly files: ReportFiles,
  ) {}

  list(asked: MemberListFile, user: User, access: Access) {
    const { search, format, withPersonalDetails } = asked;
    const day = this.reports.dayOf(asked);
    return this.files.make(
      { report: 'member_list', format, day, search },
      user,
      access,
      async (writer) => {
        const { t } = writer;
        const people = await this.finder.all(search, access, { ...REPORTED, day });
        const details = withPersonalDetails
          ? await this.finder.personalDetails(
              people.map(({ id }) => id),
              access,
            )
          : undefined;
        const sectionName = await this.#sectionNames(t);
        return {
          title: t('reports:members.title', {}),
          about: [
            ...(await this.#about(day, search, access, writer)),
            [t('reports:summary.people', {}), people.length],
          ],
          tables: [
            {
              columns: [...basicColumns(t), ...(details ? personalColumns(t) : [])],
              people: people.map((person) => {
                const known = details?.get(person.id);
                return {
                  person,
                  cells: [
                    ...basicCells(person, sectionName, t),
                    ...(details ? personalCells(known, day, writer) : []),
                  ],
                  isDetailed: known !== undefined,
                };
              }),
            },
          ],
        };
      },
    );
  }

  summary(asked: MemberSummaryFile, user: User, access: Access) {
    const { search, format } = asked;
    const day = this.reports.dayOf(asked);
    return this.files.make(
      { report: 'member_summary', format, day, search },
      user,
      access,
      async (writer) =>
        this.#countsOf(await this.reports.summary({ search, day }, access), writer, {
          title: writer.t('reports:names.member_summary', {}),
          about: await this.#about(day, search, access, writer),
        }),
    );
  }

  /** The caller checks `reports.view_totals`. */
  schoolTotals(asked: SchoolTotalsFile, user: User, access: Access) {
    const day = this.reports.dayOf(asked);
    return this.files.make(
      { report: 'school_totals', format: asked.format, day },
      user,
      access,
      async (writer) =>
        this.#countsOf(await this.reports.schoolTotals({ day }), writer, {
          title: writer.t('reports:school.title', {}),
          about: [[writer.t('reports:day.label', {}), writer.showDate(day)]],
        }),
    );
  }

  async #countsOf(
    { total, byCategory, byStatus, bySection, byGender }: MemberSummary,
    { t }: Writer,
    head: Pick<ReportContent, 'title' | 'about'>,
  ): Promise<ReportContent> {
    const sectionName = await this.#sectionNames(t);
    const learner = t('people:learner', {});
    const table = <T extends Counts>(
      title: string,
      rows: T[],
      labelOf: (row: T) => string,
    ): CountTable => ({
      title,
      columns: [
        { label: title, width: 60 },
        ...(['members', 'terminated', 'learners', 'total'] as const).map((column) => ({
          label: t(`reports:summary.${column}`, {}),
          width: 28,
        })),
      ],
      rows: rows.map((row) => [labelOf(row), ...numbersOf(row)]),
      total: [t('reports:summary.total', {}), ...numbersOf(total)],
    });
    return {
      ...head,
      tables: [
        table(t('membership:fields.category', {}), byCategory, ({ category }) =>
          category ? t(`membership:categories.${category}`, {}) : learner,
        ),
        table(t('membership:fields.status', {}), byStatus, ({ status }) =>
          status ? t(`membership:statuses.${status}`, {}) : learner,
        ),
        table(t('people:fields.sectionId', {}), bySection, ({ sectionId }) =>
          sectionName(sectionId),
        ),
        table(t('people:fields.gender', {}), byGender, ({ gender }) =>
          gender ? t(`people:genders.${gender}`, {}) : t('reports:summary.genderHidden', {}),
        ),
      ],
    };
  }

  /** The day, the Sections if the user does not see all of them, and the search. */
  async #about(
    day: IsoDate,
    { text, ...filters }: PeopleSearch,
    access: Access,
    { t, showDate }: Writer,
  ): Promise<ReportContent['about']> {
    const sectionName = await this.#sectionNames(t);
    const lists = await this.lists.all();
    const item = (list: 'education_levels' | 'occupations' | 'employment', id: string) => {
      const found = lists[list].find((one) => one.id === id);
      return found ? nameOf(t, `items.${list}`, found) : '';
    };
    const shown: {
      [F in keyof typeof filters]-?: (value: NonNullable<(typeof filters)[F]>) => string;
    } = {
      sectionId: sectionName,
      kind: (value) => t(`reports:kinds.${value}`, {}),
      category: (value) => t(`membership:categories.${value}`, {}),
      status: (value) => t(`membership:statuses.${value}`, {}),
      minAge: String,
      maxAge: String,
      gender: (value) => t(`people:genders.${value}`, {}),
      educationLevelId: (id) => item('education_levels', id),
      occupationId: (id) => item('occupations', id),
      employmentId: (id) => item('employment', id),
      profile: (value) => t(`reports:profiles.${value}`, {}),
    };
    const sections = access.sections(REPORTED.needs);
    return [
      [t('reports:day.label', {}), showDate(day)],
      ...(sections === 'all'
        ? []
        : [[t('reports:file.only', {}), sections.map(sectionName).join(', ')] as [string, Cell]]),
      ...Object.entries(filters).map(([filter, value]): [string, Cell] => [
        t(`reports:fields.${filter}`, {}),
        (shown[filter as keyof typeof shown] as (value: unknown) => string)(value),
      ]),
      ...(text === undefined ? [] : [[t('reports:file.search', {}), text] as [string, Cell]]),
    ];
  }

  async #sectionNames(t: ReadText): Promise<SectionNames> {
    const names = new Map(
      (await this.sections.on(this.clock.today())).map((section) => [
        section.id,
        nameOf(t, 'sections', section),
      ]),
    );
    return (id) => (id && names.get(id)) || t('reports:summary.noSection', {});
  }
}

const basicColumns = (t: ReadText): Column[] => [
  { label: t('people:fields.sectionId', {}), width: 28 },
  { label: t('membership:fields.category', {}), width: 30 },
  { label: t('membership:fields.status', {}), width: 25 },
];
const basicCells = (
  { sectionId, category, status }: PersonOnDay,
  sectionName: SectionNames,
  t: ReadText,
): Cell[] => [
  sectionName(sectionId),
  category ? t(`membership:categories.${category}`, {}) : t('people:learner', {}),
  status && t(`membership:statuses.${status}`, {}),
];

const personalColumns = (t: ReadText): Column[] => [
  { label: t('people:fields.gender', {}), width: 17 },
  { label: t('people:fields.birthDate', {}), width: 43 },
  { label: t('people:fields.age', {}), width: 13 },
  { label: t('reports:phone', {}), width: 34 },
];
/** Empty for those whose personal details the user may not see. */
function personalCells(
  known: PersonalInList | undefined,
  day: IsoDate,
  { t, showDate }: Writer,
): Cell[] {
  if (!known) return [null, null, null, null];
  const { gender, birthDate, phones } = known;
  return [
    gender && t(`people:genders.${gender}`, {}),
    birthDate && showDate(birthDate),
    birthDate && birthDate.date <= day ? ageOn(birthDate.date, day) : null,
    // The first is the one to call.
    phones[0] ? shownPhone(phones[0]) : null,
  ];
}

const numbersOf = ({ members, terminated, learners }: Counts): number[] => [
  ...[members, terminated, learners],
  members + terminated + learners,
];
