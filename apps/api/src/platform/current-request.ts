import { AsyncLocalStorage } from 'node:async_hooks';
import type { Access } from '@wbssms/shared/access';
import type { Response } from 'express';

interface State {
  left: AbortSignal;
  admitAgain?: () => Promise<Access>;
}

/**
 * The request being answered, for work that takes so long that things may change meanwhile. Like
 * `CurrentActor`, it follows the request through every module.
 */
export class CurrentRequest {
  readonly #requests = new AsyncLocalStorage<State>();

  run(response: Response, work: () => void): void {
    const leaving = new AbortController();
    response.once('close', () => {
      if (!response.writableFinished) leaving.abort();
    });
    this.#requests.run({ left: leaving.signal }, work);
  }

  /** Aborted once the user has gone, such as by closing the page, before the answer was sent. */
  get left(): AbortSignal {
    return this.#state().left;
  }

  /**
   * What the user may do at this moment. Refuses the request, as at its beginning, if they are not
   * signed in any more or may not use the route any more.
   */
  admitAgain(): Promise<Access> {
    const { admitAgain } = this.#state();
    if (!admitAgain) throw new Error('A public route admits everyone');
    return admitAgain();
  }

  /** Called by whatever admitted the request, with how to ask it again. */
  admittedBy(admitAgain: () => Promise<Access>): void {
    this.#state().admitAgain = admitAgain;
  }

  #state(): State {
    const state = this.#requests.getStore();
    if (!state) throw new Error('This belongs to a request, and there is none');
    return state;
  }
}
