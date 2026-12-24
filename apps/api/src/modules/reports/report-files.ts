import { HttpException, HttpStatus, Inject, Injectable, type StreamableFile } from '@nestjs/common';
import type { Access } from '@wbssms/shared/access';
import {
  dateInAddisAbaba,
  formatDate,
  type IsoDate,
  timeInAddisAbaba,
} from '@wbssms/shared/calendar';
import type { PeopleSearch } from '@wbssms/shared/people-search';
import type { ReportFormat } from '@wbssms/shared/reports';
import { NoAccess, requireAccess, type User } from '../../platform/access.ts';
import { ApiError } from '../../platform/api-error.ts';
import { Clock } from '../../platform/clock.ts';
import { CSV, type FileType, fileToSave, Refuses, XLSX } from '../../platform/contract.ts';
import { CurrentRequest } from '../../platform/current-request.ts';
import { textsIn } from '../../platform/texts.ts';
import { AuditTrail, type Json, SENSITIVE } from '../audit/index.ts';
import { People, PersonalViews, type PersonOnDay } from '../people/index.ts';
import { makeFile } from './make-file.ts';
import { type ReportContent, sheetOf, type Writer } from './report-content.ts';
import { FileTurns } from './turns.ts';

export interface WantedFile {
  /** Its name in the audit log, such as `member_list`. Its text is at `reports:names.<report>`. */
  report: string;
  format: ReportFormat;
  /** The last day that the report is about. */
  day: IsoDate;
  /** What the user searched for. The log has the filters, but not each value; see `forLog`. */
  search?: PeopleSearch;
  /** Other choices, for the log. Each needs a text at `reports:fields`. Never a typed text. */
  filters?: Record<string, Json>;
}

/** So many files one user can have on the way: one that is being made, and the others waiting. */
const EACH = 4;

/** Every route that gives a report as a file declares this. */
export const RefusesTooMany = () =>
  Refuses(HttpStatus.TOO_MANY_REQUESTS, 'The user already has as many files on the way as allowed');

/** What web servers write in their logs when nobody is there to read an answer. */
const CLIENT_CLOSED_REQUEST = 499;

const fileTypes: Record<ReportFormat, FileType> = { pdf: 'application/pdf', xlsx: XLSX, csv: CSV };

/**
 * Turns a report into a file to save. Every report goes through here, because nothing filters a file
 * afterwards: this checks that the user may see everyone who is named in it, and logs what was given
 * out before it is.
 */
@Injectable()
export class ReportFiles {
  constructor(
    @Inject(Clock) private readonly clock: Clock,
    @Inject(CurrentRequest) private readonly request: CurrentRequest,
    @Inject(AuditTrail) private readonly audit: AuditTrail,
    @Inject(People) private readonly people: People,
    @Inject(PersonalViews) private readonly views: PersonalViews,
    @Inject(FileTurns) private readonly turns: FileTurns,
  ) {}

  /**
   * Call it while answering a request. `contentOf` reads what is in the report, once it is this file's
   * turn. If the user loses access or leaves before the file is given out, nobody gets it: the log
   * then has the refusal, if they are still signed in, or `reports.export_stopped`.
   */
  async make(
    wanted: WantedFile,
    { id, preferences: { language, calendar } }: User,
    access: Access,
    contentOf: (writer: Writer) => Promise<ReportContent>,
  ): Promise<StreamableFile> {
    if (!access.mayAnywhere('reports.view') && !access.may('reports.view_totals')) {
      throw new NoAccess(['reports.view', 'reports.view_totals']);
    }
    if (this.turns.countOf(id) >= EACH) {
      throw new ApiError(
        HttpStatus.TOO_MANY_REQUESTS,
        'reports.too_many_files',
        `The user already has ${EACH} files on the way`,
      );
    }
    const { report, format, day, search, filters } = wanted;
    const details = { report, format, day, ...forLog({ ...search, ...filters }) };
    const { left } = this.request;
    try {
      return await this.turns.take({ who: id, left }, async () => {
        await this.#requireStill(access);
        const t = textsIn(language);
        const writer: Writer = { t, showDate: (value) => formatDate(value, calendar, t) };
        const content = await contentOf(writer);
        const { detailed } = await this.#requireAccessTo(content, access);
        left.throwIfAborted();

        const now = this.clock.now();
        const madeAtText = t('calendar:moment', {
          date: writer.showDate(dateInAddisAbaba(now)),
          time: timeInAddisAbaba(now),
        });
        const about: ReportContent['about'] = [
          ...content.about,
          [t('reports:file.made', {}), madeAtText],
        ];
        const sheet = sheetOf({ ...content, about }, t, { madeAt: now, madeAtText, language });
        const file = await makeFile({ sheet, format }, left);

        await this.#requireStill(access);
        left.throwIfAborted();
        // From here on the log says that the file was given out, whatever happens.
        if (detailed.length > 0) await this.views.record(detailed);
        await this.audit.recordEvent({
          action: 'reports.exported',
          details: {
            ...details,
            // It would tell how many people the hidden value holds of, and often of whom.
            rows: Object.values(details).includes(SENSITIVE)
              ? SENSITIVE
              : sheet.tables.reduce((sum, { rows }) => sum + rows.length, 0),
            ...(detailed.length > 0 && { withPersonalDetails: true }),
          },
        });
        const name = `${report.replaceAll('_', '-')}-${day}.${format}`;
        return fileToSave(file, fileTypes[format], name);
      });
    } catch (error) {
      if (error !== left.reason) throw error;
      await this.audit.recordEvent({ action: 'reports.export_stopped', details });
      throw new HttpException('The user left before the file was ready', CLIENT_CLOSED_REQUEST);
    }
  }

  /**
   * Refuses if the user lost anything that they could do when they asked, whether it matters to this
   * report or not: they may ask again, and then get what they may see now. So a report can go by the
   * access that it began with, also in what is only counted.
   */
  async #requireStill(access: Access): Promise<void> {
    const lost = (await this.request.admitAgain()).lostSince(access);
    if (lost.length > 0) throw new NoAccess(lost);
  }

  /**
   * Names are for those who may see reports of the person's Section on the day of the report. What is
   * personal is as on record now, so that needs access to the Section of today.
   */
  async #requireAccessTo({ tables }: ReportContent, access: Access) {
    const named = tables.flatMap((table) => ('people' in table ? table.people : []));
    for (const { person } of named) {
      requireAccess(access, 'reports.view', { sectionId: person.sectionId, personId: person.id });
    }
    const ids = named.filter(({ isDetailed }) => isDetailed).map(({ person }) => person.id);
    const detailed: PersonOnDay[] = [...(await this.people.byIds(ids)).values()];
    for (const { id, sectionId } of detailed) {
      requireAccess(access, 'personal_details.view', { sectionId, personId: id });
    }
    return { detailed };
  }
}

/**
 * The filters for the log. A typed text may be a name or a phone, so only that there was one. Someone's
 * Category and Status are personal, so an Auditor sees that such a filter was used, and not which.
 */
function forLog({ text, category, status, ...filters }: PeopleSearch & Record<string, Json>) {
  return {
    ...filters,
    ...(category !== undefined && { category: SENSITIVE }),
    ...(status !== undefined && { status: SENSITIVE }),
    ...(text !== undefined && { searchedText: true }),
  };
}
