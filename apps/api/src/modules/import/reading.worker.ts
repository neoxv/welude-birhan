import { parentPort, workerData } from 'node:worker_threads';
import { findPeople, type PeopleSheet, rowsToRead, type Template } from './people-sheet.ts';
import { readWorkbook, UnusableFile } from './workbook.ts';

/** Started by `FileReader` for one file. Whatever a hostile file does here, it does to this worker. */

export interface Job {
  file: Uint8Array;
  template: Template;
}
export type Answer =
  { people: PeopleSheet } | { problem: UnusableFile['problem']; fields: UnusableFile['fields'] };

function read({ file, template }: Job): Answer {
  try {
    return { people: findPeople(readWorkbook(file, rowsToRead(template)), template) };
  } catch (error) {
    // The libraries throw errors of their own, which could repeat what is in the file.
    if (!(error instanceof UnusableFile)) return { problem: 'damaged', fields: undefined };
    return { problem: error.problem, fields: error.fields };
  }
}

parentPort!.postMessage(read(workerData as Job));
