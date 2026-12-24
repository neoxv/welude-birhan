import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type { ApiErrorBody } from '@wbssms/shared/errors';
import { ApiError } from '../../platform/api-error.ts';
import { runInWorker, WorkerFailure, workerBeside } from '../../platform/worker.ts';
import type { PeopleSheet, Template } from './people-sheet.ts';
import type { Answer, Job } from './reading.worker.ts';
import type { FileProblem } from './workbook.ts';

const PROGRAM = workerBeside(import.meta.url, 'reading.worker');
/** A full template of 5,000 rows takes about a second, and several on a slow or busy computer. */
const LIMITS = { time: 10_000, memoryMb: 384 };
const FILES_AT_ONCE = 2;

/**
 * Reads the files that people upload, each in a worker of its own with a limit to its time and
 * memory, so that no file can hold up or bring down the server.
 */
@Injectable()
export class FileReader {
  readonly #logger = new Logger(FileReader.name);
  #free = FILES_AT_ONCE;
  readonly #waiting: (() => void)[] = [];

  /** The rows with people in it. Refuses the request if the file as a whole cannot be used. */
  async read(file: Uint8Array, template: Template): Promise<PeopleSheet> {
    if (this.#free > 0) this.#free -= 1;
    else await new Promise<void>((resolve) => this.#waiting.push(resolve));
    let answer: Answer;
    try {
      answer = await this.#run({ file, template });
    } finally {
      const next = this.#waiting.shift();
      if (next) next();
      else this.#free += 1;
    }
    if ('people' in answer) return answer.people;
    if (answer.failedAt) this.#logger.warn(`A file could not be read. ${answer.failedAt}`);
    throw refusalOf(answer.problem, answer.fields);
  }

  async #run(job: Job): Promise<Answer> {
    try {
      return await runInWorker<Answer>(PROGRAM, job, LIMITS);
    } catch (error) {
      if (!(error instanceof WorkerFailure)) throw error;
      this.#logger.warn(`Gave up reading a file: ${error.message}`);
      return { problem: 'too_large', fields: undefined };
    }
  }
}

/** For developers. What people read is at `import:errors.<problem>`. */
const messages: Record<FileProblem, string> = {
  not_a_workbook: 'The file is not an .xlsx workbook',
  old_or_locked: 'The file is an old .xls workbook or has a password',
  has_macros: 'The file has macros or embedded files',
  damaged: 'The file cannot be read',
  too_large: 'Reading the file takes too much memory or time',
  no_headings: 'No sheet has the headings of the template',
  headings_wrong: 'Some headings are not those of the template',
  several_sheets: 'Several sheets have people in them',
  too_many_rows: 'The file has more rows than one import may have',
  no_rows: 'The file has no people in it',
};

const refusalOf = (problem: FileProblem, fields: ApiErrorBody['fields']) =>
  new ApiError(HttpStatus.BAD_REQUEST, `import.${problem}`, messages[problem], fields);
