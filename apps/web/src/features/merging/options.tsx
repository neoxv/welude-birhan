import { type ReactNode, useId } from 'react';
import styles from './merging.module.css';

interface Props {
  legend: string;
  hint?: string;
  name: string;
  options: { value: string; label: ReactNode }[];
  /** What is wrong with choosing none. */
  error?: string | undefined;
}

/** A few options under each other, of which none is chosen at first. */
export function Options({ legend, hint, name, options, error }: Props) {
  const id = useId();
  return (
    <fieldset className={styles.options}>
      <legend>{legend}</legend>
      {hint && <p id={`${id}-hint`}>{hint}</p>}
      {options.map(({ value, label }) => (
        <label key={value} className={styles.option}>
          <input
            type="radio"
            name={name}
            value={value}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : hint && `${id}-hint`}
          />
          <span>{label}</span>
        </label>
      ))}
      <p id={`${id}-error`} className={styles.error} aria-live="polite">
        {error}
      </p>
    </fieldset>
  );
}
