import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NewSessions, Sessions } from '@wbssms/shared/attendance';
import { dateInAddisAbaba, startOfWeek } from '@wbssms/shared/calendar';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { request } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { Button } from '../../ui/button.tsx';
import { Choice } from '../../ui/choice.tsx';
import { DateField, type DateFieldHandle, type DateFieldValue } from '../../ui/date-field.tsx';
import { BackLink } from '../../ui/back-link.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Page } from '../../ui/page.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { useAccess } from '../identity/session.ts';
import { programsQuery, sessionsKey } from './attendance.ts';
import styles from './attendance.module.css';
import type { JustCreated } from './sessions-page.tsx';

type Field = keyof NewSessions;

/** Sets up one Session of a Program, or one for every week until a day. */
export function NewSessionsPage() {
  const { t } = useTranslation();
  const { today } = useDates();
  const access = useAccess();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const programs = useQuery(programsQuery);
  const form = useRef<HTMLFormElement>(null);
  const dateField = useRef<DateFieldHandle>(null);
  const untilField = useRef<DateFieldHandle>(null);
  const [date, setDate] = useState<DateFieldValue>({ date: today, precision: 'day' });
  const [until, setUntil] = useState<DateFieldValue>();
  const [isWeekly, setIsWeekly] = useState(false);
  const [wrong, setWrong] = useState<Field[]>([]);
  const create = useMutation({
    mutationFn: (sessions: NewSessions) =>
      request(Sessions, 'POST', '/attendance/sessions', sessions),
    onSuccess: ({ items }) => {
      void queryClient.invalidateQueries({ queryKey: sessionsKey });
      const week = startOfWeek(dateInAddisAbaba(new Date(items[0]!.startsAt)));
      const state: JustCreated = { created: items.length };
      return navigate(`/attendance/sessions?week=${week}`, { state });
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (create.isPending) return;
    const typed = Object.fromEntries(new FormData(event.currentTarget));
    const { data, error } = NewSessions.safeParse({
      ...typed,
      date: typeof date === 'object' ? date.date : undefined,
      // Leaving the last day of a series out must not turn it into a single Session.
      ...(isWeekly && { weeklyUntil: typeof until === 'object' ? until.date : '' }),
    });
    const problems = error?.issues.map(({ path }) => path[0] as Field) ?? [];
    setWrong(problems);
    if (data) return create.mutate(data);
    const first = (['programId', 'date', 'time', 'location', 'weeklyUntil'] as const).find(
      (field) => problems.includes(field),
    );
    if (first === 'date') dateField.current?.focus();
    else if (first === 'weeklyUntil') untilField.current?.focus();
    else form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  };
  const errorOf = (field: Field, text: string) => (wrong.includes(field) ? text : undefined);
  const offered = programs.data?.items ?? [];

  return (
    <Page
      title={t('attendance:sessions.add')}
      actions={<BackLink to="/attendance/sessions">{t('attendance:sessions.all')}</BackLink>}
    >
      {programs.error && <Failure error={programs.error} onRetry={() => void programs.refetch()} />}
      {programs.data && offered.length === 0 && (
        <p>
          {t('attendance:sessions.noProgram')}{' '}
          {access.mayAnywhere('programs.manage') && (
            <Link to="/attendance/programs">{t('attendance:programs.add')}</Link>
          )}
        </p>
      )}
      <form ref={form} className={styles.form} noValidate onSubmit={submit}>
        <SelectField
          label={t('attendance:fields.programId')}
          name="programId"
          emptyOption={t('attendance:sessions.choose')}
          options={offered.map(({ id, name }) => ({ value: id, label: name }))}
          error={errorOf('programId', t('attendance:sessions.programMissing'))}
        />
        <DateField
          ref={dateField}
          label={isWeekly ? t('attendance:sessions.firstDay') : t('attendance:sessions.day')}
          defaultValue={{ date: today, precision: 'day' }}
          onChange={setDate}
          error={errorOf('date', t('attendance:sessions.dayMissing'))}
        />
        <TextField
          label={t('attendance:sessions.time')}
          name="time"
          type="time"
          hint={t('attendance:sessions.timeHint')}
          error={errorOf('time', t('attendance:sessions.timeMissing'))}
        />
        <TextField
          label={t('attendance:fields.location')}
          name="location"
          autoComplete="off"
          error={errorOf('location', t('attendance:sessions.locationWrong'))}
        />
        <Choice
          label={t('attendance:sessions.howOften')}
          options={[
            { value: 'once', label: t('attendance:sessions.once') },
            { value: 'weekly', label: t('attendance:sessions.weekly') },
          ]}
          value={isWeekly ? 'weekly' : 'once'}
          onChange={(value) => {
            setIsWeekly(value === 'weekly');
            setUntil(undefined);
          }}
        />
        {isWeekly && (
          <DateField
            ref={untilField}
            label={t('attendance:sessions.lastDay')}
            onChange={setUntil}
            hint={t('attendance:sessions.lastDayHint')}
            error={errorOf('weeklyUntil', t('attendance:sessions.lastDayMissing'))}
          />
        )}
        {create.error && <Failure error={create.error} />}
        <Button type="submit" look="main" busy={create.isPending}>
          {t('attendance:sessions.submit')}
        </Button>
      </form>
    </Page>
  );
}
