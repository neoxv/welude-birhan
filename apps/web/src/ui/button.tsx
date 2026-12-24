import type { ButtonHTMLAttributes } from 'react';
import { Link, type LinkProps } from 'react-router';
import styles from './button.module.css';

interface Props extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'> {
  /** `main` for the one action a page is for; `onGreen` inside the school's bar. */
  look?: 'main' | 'plain' | 'onGreen';
  /** Shows that the action is under way and ignores further presses. */
  busy?: boolean;
}

export function Button({ look = 'plain', busy = false, type = 'button', onClick, ...rest }: Props) {
  return (
    <button
      {...rest}
      type={type}
      className={`${styles.button} ${styles[look]}`}
      // Unlike `disabled`, this keeps the keyboard focus where it is.
      aria-disabled={busy || undefined}
      onClick={(event) => (busy ? event.preventDefault() : onClick?.(event))}
    />
  );
}

/** Looks like a button and leads to another page. */
export const ButtonLink = ({ look = 'plain', ...rest }: LinkProps & Pick<Props, 'look'>) => (
  <Link {...rest} className={`${styles.button} ${styles.link} ${styles[look]}`} />
);
