import { AsyncLocalStorage } from 'node:async_hooks';

export interface Actor {
  id: string;
  username: string;
}

/**
 * Who is behind the work being done, for the audit trail. It follows a request through every module,
 * so that nobody has to pass it on. Commands and jobs have none: there the system itself acts.
 */
export class CurrentActor {
  readonly #request = new AsyncLocalStorage<{ actor?: Actor }>();

  runRequest(work: () => void): void {
    this.#request.run({}, work);
  }

  get(): Actor | undefined {
    return this.#request.getStore()?.actor;
  }

  /** Called once it is known who makes the request. */
  set({ id, username }: Actor): void {
    const request = this.#request.getStore();
    if (request) request.actor = { id, username };
  }
}
