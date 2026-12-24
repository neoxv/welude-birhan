import { parentPort, workerData } from 'node:worker_threads';
import type { ReportFormat } from '@wbssms/shared/reports';
import { makeCsv } from './csv.ts';
import type { Sheet } from './report-content.ts';
import { makeReportPdf } from './report-pdf.ts';
import { makeWorkbook } from './workbook.ts';

/** Started by `makeFile` for one file. Drawing thousands of rows takes seconds of a processor. */

export interface Job {
  sheet: Sheet;
  format: ReportFormat;
}
export type Answer = { file: Uint8Array } | { failedAt: string };

// Without the message, which could repeat what is in the report.
Error.prepareStackTrace = (error, places) => [error.name, ...places].join('\n    at ');

const makers = { pdf: makeReportPdf, xlsx: makeWorkbook, csv: makeCsv };

async function make({ sheet, format }: Job): Promise<Answer> {
  try {
    return { file: new Uint8Array(await makers[format](sheet)) };
  } catch (error) {
    return { failedAt: (error instanceof Error && error.stack) || 'an unknown place' };
  }
}

const answer = await make(workerData as Job);
parentPort!.postMessage(answer, 'file' in answer ? [answer.file.buffer as ArrayBuffer] : []);
