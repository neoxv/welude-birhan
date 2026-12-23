import type { FormEvent, ReactNode, Ref } from 'react';
import { Button } from './button.tsx';
import { Failure } from './failure.tsx';
import styles from './part-form.module.css';

interface Props {
  title: string;
  submit: string;
  busy: boolean;
  error: unknown;
  form: Ref<HTMLFormElement>;
  onSubmit: (form: HTMLFormElement) => void;
  children: ReactNode;
}

/** A form in the middle of a page that stays closed until it is needed. */
export function PartForm({ title, submit, busy, error, form, onSubmit, children }: Props) {
  return (
    <details className={styles.part}>
      <summary>{title}</summary>
      <form
        ref={form}
        className={styles.form}
        noValidate
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          if (!busy) onSubmit(event.currentTarget);
        }}
      >
        {children}
        {error ? <Failure error={error} /> : null}
        <div>
          <Button type="submit" look="main" busy={busy}>
            {submit}
          </Button>
        </div>
      </form>
    </details>
  );
}
