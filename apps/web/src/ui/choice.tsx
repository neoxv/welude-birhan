import { useId } from 'react';
import styles from './choice.module.css';

interface Props<T extends string> {
  /** What is being chosen. Read aloud, but not shown: the options must speak for themselves. */
  label: string;
  /** `language` is that of the option's own label, where it differs from the page's. */
  options: { value: T; label: string; language?: string }[];
  value: T;
  onChange: (value: T) => void;
  look?: 'plain' | 'onGreen';
}

/** Two or three short options side by side, of which one is always chosen. */
export function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
  look = 'plain',
}: Props<T>) {
  const name = useId();
  return (
    <fieldset className={`${styles.choice} ${styles[look]}`}>
      <legend className={styles.legend}>{label}</legend>
      {options.map((option) => (
        <label key={option.value} className={styles.option} lang={option.language}>
          <input
            type="radio"
            name={name}
            className={styles.input}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}
