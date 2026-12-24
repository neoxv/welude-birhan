import type { ReactNode } from 'react';
import styles from './foldable.module.css';

interface Props {
  title: string;
  /** Keeps what was typed while something else takes its place. */
  hidden?: boolean | undefined;
  children: ReactNode;
}

/** A part of a page that stays closed until it is needed, so that the rest fits on a phone. */
export function Foldable({ title, hidden, children }: Props) {
  return (
    <details className={styles.foldable} hidden={hidden}>
      <summary>{title}</summary>
      <div className={styles.content}>{children}</div>
    </details>
  );
}
