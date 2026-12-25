import type { ReactNode } from 'react';
import styles from './facts.module.css';

export type Fact = [name: string, value: ReactNode];

interface Props {
  /** Leave one out by giving nothing in its place. */
  facts: readonly (Fact | null | undefined | false | '')[];
  /** Puts them in a panel of their own. Leave it out where they are in one already. */
  framed?: boolean;
}

/** What is known about something, as names with their values. */
export function Facts({ facts, framed = false }: Props) {
  return (
    <dl className={framed ? styles.framed : styles.facts}>
      {facts.map(
        (fact) =>
          fact && (
            <div key={fact[0]}>
              <dt>{fact[0]}</dt>
              <dd>{fact[1]}</dd>
            </div>
          ),
      )}
    </dl>
  );
}
