interface Turn {
  who: string;
  begin: () => void;
}

/**
 * Lets only so many pieces of work go on at once, and one of each user. The others wait in the order
 * in which they came, so whoever asks for many holds up nobody but themselves.
 */
export class Turns {
  readonly #atOnce: number;
  readonly #atWork = new Set<string>();
  readonly #waiting: Turn[] = [];

  constructor(atOnce: number) {
    this.#atOnce = atOnce;
  }

  /** How many of a user's pieces are going on or waiting. */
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
    while (this.#atWork.size < this.#atOnce) {
      const next = this.#waiting.findIndex(({ who }) => !this.#atWork.has(who));
      if (next === -1) return;
      const [turn] = this.#waiting.splice(next, 1);
      this.#atWork.add(turn!.who);
      turn!.begin();
    }
  }
}
