import { parentPort, workerData } from 'node:worker_threads';
import { findPeople, type PeopleSheet, rowsToRead, type Template } from './people-sheet.ts';
import { readWorkbook, UnusableFile } from './workbook.ts';

/** Started by `FileReader` for one file. Whatever a hostile file does here, it does to this worker. */

export interface Job {
  file: Uint8Array;
  template: Template;
}
export type Answer =
  | { people: PeopleSheet }
  | {
      problem: UnusableFile['problem'];
      fields: UnusableFile['fields'];
      /** Where reading failed for another reason than those that are foreseen, for the log. */
      failedAt?: string;
    };

// Without the message, which could repeat what is in the file.
Error.prepareStackTrace = (error, places) => [error.name, ...places].join('\n    at ');

function read({ file, template }: Job): Answer {
  try {
    return { people: findPeople(readWorkbook(file, rowsToRead(template)), template) };
  } catch (error) {
    if (error instanceof UnusableFile) return { problem: error.problem, fields: error.fields };
    // The libraries do not say what they stumble over, so it may also be a mistake in this program.
    const failedAt = error instanceof Error ? error.stack : undefined;
    return { problem: 'damaged', fields: undefined, ...(failedAt && { failedAt }) };
  }
}

parentPort!.postMessage(read(workerData as Job));
