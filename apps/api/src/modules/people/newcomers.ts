import { Injectable } from '@nestjs/common';

/** What has to be done for people who have just been registered. */
type Work = (personIds: readonly string[], options: Options) => Promise<void>;
interface Options {
  /** False if the caller says in the entry of each person that this was done for them too. */
  isLogged: boolean;
}

/**
 * Lets other modules take part in the registration of a person. Those that depend on this one, such
 * as the cards module, cannot be called by it: they say here what is to be done instead.
 */
@Injectable()
export class Newcomers {
  readonly #work: Work[] = [];

  /** Called once, in the constructor of a service. The work joins the transaction that registers. */
  whenRegistered(work: Work): void {
    this.#work.push(work);
  }

  /** Call it at the end of any transaction that makes people Learners. */
  async registered(personIds: readonly string[], options = { isLogged: true }): Promise<void> {
    for (const work of this.#work) await work(personIds, options);
  }
}
