import type { ReactNode } from 'react';
import styles from './badge.module.css';

interface Props {
  /** `good` for what is as it should be, `notable` for what somebody should look at. */
  tone?: 'good' | 'plain' | 'notable';
  children: ReactNode;
}

/** A short state, such as that of a Session. The words say it, and the colour helps to find it. */
export function Badge({ tone = 'plain', children }: Props) {
  return <span className={`${styles.badge} ${styles[tone]}`}>{children}</span>;
}
