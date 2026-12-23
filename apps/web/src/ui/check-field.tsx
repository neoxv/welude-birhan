import { type InputHTMLAttributes, useId } from 'react';
import styles from './check-field.module.css';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'className' | 'type'> {
  label: string;
  /** What is wrong with leaving it empty. */
  error?: string | undefined;
}

/** A box to tick, with its text beside it. */
export function CheckField({ label, error, ...rest }: Props) {
  const id = useId();
  return (
    <div>
      <label className={styles.check}>
        <input
          {...rest}
          type="checkbox"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? id : undefined}
        />
        {label}
      </label>
      <p id={id} className={styles.error} aria-live="polite">
        {error}
      </p>
    </div>
  );
}
