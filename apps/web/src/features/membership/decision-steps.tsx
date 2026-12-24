import { useMutation, useQueryClient } from '@tanstack/react-query';
import { NewDecision, SPECIAL_REGULAR_YEARS } from '@wbssms/shared/decisions';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ApiFailure, command } from '../../api.ts';
import type { Draft, useWrongFields } from '../../form.ts';
import { Button } from '../../ui/button.tsx';
import { type Fact, Facts } from '../../ui/facts.tsx';
import { PartForm } from '../../ui/part-form.tsx';
import { peopleKey } from '../people/people.ts';
import styles from './membership.module.css';

interface Props {
  title: string;
  /** The name of the button that records it. */
  submit: string;
  /** What to say once it is recorded. */
  done: string;
  personId: string;
  form: RefObject<HTMLFormElement | null>;
  wrongFields: ReturnType<typeof useWrongFields>;
  isLoading?: boolean;
  /** What was filled in, in the shape of the contract. */
  read: (form: HTMLFormElement) => Draft;
  /** The fields that this decision needs and does not have, beyond what the contract says. */
  missing?: (decision: NewDecision) => string[];
  /** Everything that will be recorded, to compare with the paper. */
  facts: (decision: NewDecision) => Fact[];
  /** What else follows from it. */
  effects: ReactNode;
  onDone: (message: string | undefined) => void;
  children: ReactNode;
}

/**
 * A decision in two steps, because it can never be removed: filling it in, and recording it after a
 * look at exactly what will be recorded.
 */
export function DecisionSteps(props: Props) {
  const { title, submit, done, personId, form, wrongFields, onDone, children } = props;
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [ready, setReady] = useState<NewDecision>();
  const record = useMutation({
    mutationFn: (decision: NewDecision) =>
      command('POST', `/people/${personId}/decisions`, decision),
    onSuccess: () => {
      onDone(done);
      return queryClient.invalidateQueries({ queryKey: peopleKey });
    },
    onError: (error) => {
      setReady(undefined);
      if (error instanceof ApiFailure) wrongFields.setWrong(error.fields.map(({ path }) => path));
      // What was possible may have changed since the page was opened.
      void queryClient.invalidateQueries({ queryKey: [...peopleKey, 'decisions', personId] });
    },
  });
  return (
    <PartForm
      title={title}
      submit={ready ? submit : t('membership:decisions.summary.next')}
      busy={record.isPending || !!props.isLoading}
      error={record.error}
      form={form}
      onSubmit={(current) => {
        onDone(undefined);
        if (ready) return record.mutate(ready);
        record.reset();
        const decision = wrongFields.check(NewDecision, props.read(current));
        const missing = (decision && props.missing?.(decision)) ?? [];
        if (missing.length > 0) wrongFields.setWrong(missing);
        else setReady(decision);
      }}
    >
      {ready && (
        <Summary
          facts={props.facts(ready)}
          effects={props.effects}
          onChange={() => {
            flushSync(() => setReady(undefined));
            form.current?.querySelector<HTMLElement>('input, select')?.focus();
          }}
        />
      )}
      <div className={styles.steps} hidden={ready !== undefined}>
        {children}
      </div>
    </PartForm>
  );
}

interface SummaryProps {
  facts: Fact[];
  effects: ReactNode;
  onChange: () => void;
}

function Summary({ facts, effects, onChange }: SummaryProps) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <section className={styles.steps} aria-labelledby="decision-summary">
      <h3 id="decision-summary" ref={heading} tabIndex={-1}>
        {t('membership:decisions.summary.title')}
      </h3>
      <p>{t('membership:decisions.summary.explanation')}</p>
      <Facts facts={facts} />
      {effects}
      <Button onClick={onChange}>{t('membership:decisions.summary.change')}</Button>
    </section>
  );
}

/** Warns that Special Regular, which is still to come, goes with what is being decided. */
export function EndsSpecialRegular() {
  const { t } = useTranslation();
  return <p>{t('membership:decisions.endsSpecialRegular', { needed: SPECIAL_REGULAR_YEARS })}</p>;
}
