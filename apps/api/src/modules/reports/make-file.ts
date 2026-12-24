import { Worker } from 'node:worker_threads';
import type { Answer, Job } from './making.worker.ts';

/** TypeScript during development and in tests, JavaScript once it is built. */
const PROGRAM = new URL(
  import.meta.url.endsWith('.ts') ? './making.worker.ts' : './making.worker.js',
  import.meta.url,
);
/** 5,000 rows take a few seconds on a slow computer. Whatever takes so long will never end. */
const TIME_LIMIT = 60_000;
/** 5,000 rows as PDF need some 100. */
const MEMORY_LIMIT_MB = 384;

/**
 * Makes the file in a worker of its own, so that everyone else is answered meanwhile, also on a
 * computer with few processors. If `signal` is aborted, it stops at once and throws the reason.
 */
export function makeFile(job: Job, signal: AbortSignal): Promise<Buffer> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(PROGRAM, {
      workerData: job,
      resourceLimits: { maxOldGenerationSizeMb: MEMORY_LIMIT_MB },
      // Nothing about the server is of use to it.
      env: {},
    });
    const end = (settle: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', leave);
      settle();
      void worker.terminate();
    };
    const fail = (reason: string) =>
      end(() => reject(new Error(`A report could not be made: ${reason}`)));
    const leave = () => end(() => reject(signal.reason as Error));
    const timer = setTimeout(() => fail('it took too long'), TIME_LIMIT);
    signal.addEventListener('abort', leave, { once: true });
    worker.on('message', (answer: Answer) => {
      if ('failedAt' in answer) fail(answer.failedAt);
      else end(() => resolve(Buffer.from(answer.file.buffer)));
    });
    // Only the code, because the message could repeat what is in the report.
    worker.on('error', (error) => fail((error as NodeJS.ErrnoException).code ?? error.name));
  });
}
