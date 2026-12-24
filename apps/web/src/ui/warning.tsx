import type { ReactNode } from 'react';
import styles from './warning.module.css';

/** Something to read before going on. Nothing is wrong, which `Failure` would say. */
export function Warning({ children }: { children: ReactNode }) {
  return <div className={styles.warning}>{children}</div>;
}
