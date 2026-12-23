import styles from './notice.module.css';

/** Tells what has just been done. Keep it on the page, and give it a message when there is one. */
export function Notice({ children }: { children?: string | undefined }) {
  return (
    <p role="status" className={styles.notice}>
      {children}
    </p>
  );
}
