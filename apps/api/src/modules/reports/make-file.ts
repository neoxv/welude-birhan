import { runInWorker, WorkerFailure, workerBeside } from '../../platform/worker.ts';
import type { Answer, Job } from './making.worker.ts';

const PROGRAM = workerBeside(import.meta.url, 'making.worker');
/**
 * 5,000 rows take a few seconds on a slow computer. Whatever takes so long will never end. As PDF
 * they need some 100 MB.
 */
const LIMITS = { time: 60_000, memoryMb: 384 };

/**
 * Makes the file in a worker of its own, so that everyone else is answered meanwhile, also on a
 * computer with few processors. If `signal` is aborted, it stops at once and throws the reason.
 */
export async function makeFile(job: Job, signal: AbortSignal): Promise<Buffer> {
  const failure = (reason: string) => new Error(`A report could not be made: ${reason}`);
  try {
    const answer = await runInWorker<Answer>(PROGRAM, job, LIMITS, signal);
    if ('failedAt' in answer) throw new WorkerFailure(answer.failedAt);
    return Buffer.from(answer.file.buffer);
  } catch (error) {
    throw error instanceof WorkerFailure ? failure(error.message) : error;
  }
}
