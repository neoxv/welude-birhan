import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import type { IsoDate } from '@wbssms/shared/calendar';
import { Gender } from '@wbssms/shared/people';
import type {
  Counts,
  MemberList,
  MemberListQuery,
  MemberReport,
  MemberSummary,
} from '@wbssms/shared/reports';
import { Category, Status } from '@wbssms/shared/standing';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { type PeopleCounted, PeopleFinder } from '../people/index.ts';
import { Sections } from '../settings/index.ts';

/** Whom these reports are about: the Learners and Members whom the user may see reports of. */
export const REPORTED = { needs: 'reports.view', registeredOnly: true } as const;

/** Who belongs to the school, listed and counted, as it was on any day until today. */
@Injectable()
export class MemberReports {
  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(PeopleFinder) private readonly finder: PeopleFinder,
    @Inject(Sections) private readonly sections: Sections,
  ) {}

  async list({ search, page, ...asked }: MemberListQuery, access: Access): Promise<MemberList> {
    const day = this.dayOf(asked);
    return { day, ...(await this.finder.page({ ...search, page }, access, { ...REPORTED, day })) };
  }

  /** Counts the people of the list. */
  async summary({ search, ...asked }: MemberReport, access: Access): Promise<MemberSummary> {
    const day = this.dayOf(asked);
    const groups = await this.finder.count(search, access, { ...REPORTED, day });
    return this.#summaryOf(groups, day, access.sections(REPORTED.needs));
  }

  /** Counts the whole school. The caller checks `reports.view_totals`. */
  async schoolTotals(asked: { day?: IsoDate | undefined }): Promise<MemberSummary> {
    const day = this.dayOf(asked);
    return this.#summaryOf(await this.finder.countSchool(day), day, 'all');
  }

  /**
   * The day of a report. What is decided for a day to come is for HR alone, and who will register
   * until then is not known, so there is no report about the future.
   */
  dayOf({ day = this.clock.today() }: { day?: IsoDate | undefined }): IsoDate {
    if (day > this.clock.today()) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'reports.day_in_future',
        'A report is about today or a day in the past',
        [{ path: 'day', message: 'must not be after today' }],
      );
    }
    return day;
  }

  async #summaryOf(
    groups: PeopleCounted[],
    day: IsoDate,
    shown: 'all' | readonly string[],
  ): Promise<MemberSummary> {
    const sections = (await this.sections.on(this.clock.today()))
      .map(({ id }) => id)
      .filter((id) => shown === 'all' || shown.includes(id));
    /** A row for each of these values, and one for null if it is `always` there or counts someone. */
    const rows = <K extends keyof PeopleCounted, V extends PeopleCounted[K]>(
      field: K,
      values: readonly V[],
      always = false,
    ): (Counts & Record<K, V | null>)[] =>
      [...values, null].flatMap((value) => {
        const those = groups.filter((group) => group[field] === value);
        if (value === null && !always && those.length === 0) return [];
        return [{ [field]: value, ...sum(those) } as Counts & Record<K, V | null>];
      });
    return {
      day,
      total: sum(groups),
      byCategory: rows('category', Category.options, true),
      byStatus: rows('status', Status.options, true),
      bySection: rows('sectionId', sections),
      byGender: rows('gender', Gender.options),
    };
  }
}

function sum(groups: readonly PeopleCounted[]): Counts {
  const counts = { members: 0, terminated: 0, learners: 0 };
  for (const { isLearner, status, count } of groups) {
    counts[isLearner ? 'learners' : status === 'terminated' ? 'terminated' : 'members'] += count;
  }
  return counts;
}
