import type { FieldsetHTMLAttributes, ReactNode } from 'react';
import styles from './choices.module.css';

interface Props extends Omit<FieldsetHTMLAttributes<HTMLFieldSetElement>, 'className'> {
  legend: string;
  /** The boxes to tick, each in a `<label>` with its text, in a `<div>`. A hint can stand above. */
  children: ReactNode;
}

/** Several boxes to tick under one question. */
export function Choices({ legend, children, ...rest }: Props) {
  return (
    <fieldset {...rest} className={styles.choices}>
      <legend>{legend}</legend>
      {children}
    </fieldset>
  );
}
