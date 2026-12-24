import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type AttendanceStatus, FoundPeople, NewCorrection } from '@wbssms/shared/attendance';
import { fullName } from '@wbssms/shared/people';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { command } from '../../api.ts';
import { type Draft, readInputs, useWrongFields } from '../../form.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { PartForm } from '../../ui/part-form.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { PersonSearch } from '../people/person-search.tsx';
import { sessionsKey } from './attendance.ts';
import styles from './attendance.module.css';
import type { PersonAt } from './columns.tsx';

/** For someone who did not come and was not expected: the contract says null, a form cannot. */
const NOT_THERE = 'none';
type Choice = AttendanceStatus | typeof NOT_THERE;

function useCorrection(sessionId: string, onDone: (message: string) => void) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const { isWrong, check } = useWrongFields(form);
  const correct = useMutation({
    mutationFn: (correction: NewCorrection) =>
      command('POST', `/attendance/sessions/${sessionId}/corrections`, correction),
    onSuccess: () => onDone(t('attendance:corrections.done')),
    // Also after a refusal: the Session may just have locked, or a decision been recorded.
    onSettled: () => queryClient.invalidateQueries({ queryKey: sessionsKey }),
  });
  const submit = (current: HTMLFormElement, start: Draft) => {
    const draft = readInputs(current, start);
    const correction = check(NewCorrection, {
      ...draft,
      ...(draft.status === NOT_THERE && { status: null }),
    });
    if (correction) correct.mutate(correction);
  };
  return { form, isWrong, submit, busy: correct.isPending, error: correct.error };
}

function Fields({ choices, isWrong }: { choices: Choice[]; isWrong: (field: string) => boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <SelectField
        label={t('attendance:corrections.status')}
        name="status"
        emptyOption={t('people:form.choose')}
        options={choices.map((value) => ({
          value,
          label:
            value === NOT_THERE
              ? t('attendance:corrections.notThere')
              : t(`attendance:statuses.${value}`),
        }))}
        error={isWrong('status') ? t('attendance:corrections.statusMissing') : undefined}
      />
      <TextField
        label={t('attendance:corrections.reason')}
        name="reason"
        autoComplete="off"
        hint={t('attendance:corrections.reasonHint')}
        error={isWrong('reason') ? t('attendance:corrections.reasonWrong') : undefined}
      />
    </>
  );
}

interface CorrectSomeoneProps {
  sessionId: string;
  item: PersonAt;
  onDone: (message: string) => void;
  onCancel: () => void;
}

/** Corrects what is recorded about someone. Offers only what they can have been. */
export function CorrectSomeone({ sessionId, item, onDone, onCancel }: CorrectSomeoneProps) {
  const { t } = useTranslation();
  const { form, isWrong, submit, busy, error } = useCorrection(sessionId, onDone);
  const heading = useRef<HTMLHeadingElement>(null);
  // It appears above the list that was being read.
  useEffect(() => heading.current?.focus(), []);
  const { person, record, corrections } = item;
  const now: Choice = record?.status ?? NOT_THERE;
  const choices: Choice[] = ['present', 'late', corrections?.ifMissing ?? NOT_THERE];

  return (
    <section className={styles.checkIn} aria-label={t('attendance:corrections.start')}>
      <h2 ref={heading} tabIndex={-1}>
        {t('attendance:corrections.correct', { name: fullName(person) })}
      </h2>
      <p>
        {t('attendance:corrections.now', {
          status:
            now === NOT_THERE
              ? t('attendance:corrections.nothing')
              : t(`attendance:statuses.${now}`),
        })}
      </p>
      <form
        ref={form}
        className={styles.search}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) submit(event.currentTarget, { personId: person.id });
        }}
      >
        <Fields choices={choices.filter((choice) => choice !== now)} isWrong={isWrong} />
        {error && <Failure error={error} />}
        <div className={styles.buttons}>
          <Button type="submit" look="main" busy={busy}>
            {t('attendance:corrections.submit')}
          </Button>
          <Button onClick={onCancel}>{t('attendance:corrections.cancel')}</Button>
        </div>
      </form>
    </section>
  );
}

interface AddSomeoneProps {
  sessionId: string;
  onDone: (message: string) => void;
}

/** Adds someone who came and was not checked in, whom nobody expected either. */
export function AddSomeone({ sessionId, onDone }: AddSomeoneProps) {
  const { t } = useTranslation();
  const { form, isWrong, submit, busy, error } = useCorrection(sessionId, onDone);

  return (
    <PartForm
      title={t('attendance:corrections.add')}
      submit={t('attendance:corrections.submitAdd')}
      busy={busy}
      error={error}
      form={form}
      onSubmit={(current) => submit(current, {})}
    >
      <PersonSearch
        name="personId"
        path={`/attendance/sessions/${sessionId}/corrections/name-search`}
        answer={FoundPeople}
        isWrong={isWrong('personId')}
      />
      <Fields choices={['present', 'late']} isWrong={isWrong} />
    </PartForm>
  );
}
