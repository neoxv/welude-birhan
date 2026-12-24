import type { SelectHTMLAttributes } from 'react';
import { Field, type FieldProps } from './field.tsx';
import styles from './field.module.css';

interface Props
  extends
    FieldProps,
    Omit<SelectHTMLAttributes<HTMLSelectElement>, 'id' | 'className' | 'children'> {
  name: string;
  /** Shown first, and stands for no choice. Leave it out where something is always chosen. */
  emptyOption?: string;
  options: readonly { value: string; label: string }[];
  ref?: React.Ref<HTMLSelectElement>;
}

export function SelectField({ label, hint, error, emptyOption, options, ...rest }: Props) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(control) => (
        <select {...rest} {...control} className={styles.input}>
          {emptyOption !== undefined && <option value="">{emptyOption}</option>}
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
