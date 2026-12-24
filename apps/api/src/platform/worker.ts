import { Worker } from 'node:worker_threads';

/** Why a worker gave no answer. It never repeats what the worker was working on. */
export class WorkerFailure extends Error {}

interface Limits {
  /** In milliseconds. */
  time: number;
  memoryMb: number;
}

/**
 * The program of a worker beside the file whose `import.meta.url` this is. It is TypeScript during
 * development and in tests, and JavaScript once it is built.
 */
export const workerBeside = (url: string, name: string): URL =>
  new URL(`./${name}.${url.endsWith('.ts') ? 'ts' : 'js'}`, url);

/**
 * Lets a worker of its own do one job, so that everyone else is answered meanwhile, and gives the
 * first message that it posts. If it needs too much time or memory, or fails, this throws a
 * `WorkerFailure`. If `signal` is aborted, it stops at once and throws the reason.
 */
export async function runInWorker<Answer>(
  program: URL,
  job: unknown,
  { time, memoryMb }: Limits,
  signal?: AbortSignal,
): Promise<Answer> {
  signal?.throwIfAborted();
  const worker = new Worker(program, {
    workerData: job,
    resourceLimits: { maxOldGenerationSizeMb: memoryMb },
    // Nothing about the server is of use to it.
    env: {},
  });
  const { promise, resolve, reject } = Promise.withResolvers<Answer>();
  const fail = (reason: string) => reject(new WorkerFailure(reason));
  const leave = () => reject(signal!.reason as Error);
  const timer = setTimeout(() => fail('it took too long'), time);
  signal?.addEventListener('abort', leave, { once: true });
  worker.on('message', resolve);
  // Only the code, because the message could repeat what the job is about.
  worker.on('error', (error) => fail((error as NodeJS.ErrnoException).code ?? error.name));
  try {
    return await promise;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', leave);
    void worker.terminate();
  }
}
