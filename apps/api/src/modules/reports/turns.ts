import { availableParallelism } from 'node:os';
import { Injectable } from '@nestjs/common';

interface Turn {
  who: string;
  begin: () => void;
}

/**
 * Lets only so many pieces of work go on at once, and one of each user. The next is that of whoever
 * had no turn for the longest time, so a user who asks for many holds up nobody but themselves.
 */
@Injectable()
export class Turns {
  /**
   * The other half of the processors is for the database and for answering everyone else. With more
   * than two at once, each would only take longer and all of them more memory.
   */
  atOnce = Math.min(2, Math.max(1, Math.floor(availableParallelism() / 2)));
  readonly #atWork = new Set<string>();
  readonly #waiting: Turn[] = [];
  /** Who had a turn since the line was last empty, the longest ago first. */
  readonly #served = new Set<string>();

  /** How many pieces of work of this user are going on or waiting. */
  countOf(who: string): number {
    return this.#waiting.filter((turn) => turn.who === who).length + Number(this.#atWork.has(who));
  }

  /** Throws the reason of `left` if it is aborted while the work waits, which then never begins. */
  async take<T>(who: string, left: AbortSignal, work: () => Promise<T>): Promise<T> {
    await this.#turnOf(who, left);
    try {
      return await work();
    } finally {
      this.#atWork.delete(who);
      this.#beginNext();
    }
  }

  #turnOf(who: string, left: AbortSignal): Promise<void> {
    left.throwIfAborted();
    return new Promise((resolve, reject) => {
      const leave = () => {
        this.#waiting.splice(this.#waiting.indexOf(turn), 1);
        reject(left.reason as Error);
      };
      const turn: Turn = {
        who,
        begin: () => {
          left.removeEventListener('abort', leave);
          resolve();
        },
      };
      left.addEventListener('abort', leave, { once: true });
      this.#waiting.push(turn);
      this.#beginNext();
    });
  }

  #beginNext(): void {
    while (this.#atWork.size < this.atOnce) {
      const turn = this.#next();
      if (!turn) break;
      this.#waiting.splice(this.#waiting.indexOf(turn), 1);
      this.#atWork.add(turn.who);
      this.#served.delete(turn.who);
      this.#served.add(turn.who);
      turn.begin();
    }
    if (this.#waiting.length === 0 && this.#atWork.size === 0) this.#served.clear();
  }

  #next(): Turn | undefined {
    const free = this.#waiting.filter(({ who }) => !this.#atWork.has(who));
    const longestAgo = [...this.#served].find((who) => free.some((turn) => turn.who === who));
    return (
      free.find(({ who }) => !this.#served.has(who)) ?? free.find(({ who }) => who === longestAgo)
    );
  }
}
