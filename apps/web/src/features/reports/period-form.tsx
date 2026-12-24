import { monthsIn, periodOf, yearRange } from '@wbssms/shared/calendar';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useDates } from '../../dates.ts';
import { Button } from '../../ui/button.tsx';
import { Choice } from '../../ui/choice.tsx';
import { DateField, type DateFieldHandle, type DateFieldValue } from '../../ui/date-field.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { calendarPeriodOf, partsOf, type Period } from './attendance.ts';
import styles from './reports.module.css';

interface Props {
  period: Period;
  /** Where the report on another period is. */
  addressOf: (period: Period) => string;
}

/**
 * Asks for a month or a year in the user's calendar, or for two days. Give it the period and the
 * calendar as its `key`, so that it follows both.
 */
export function PeriodForm({ period, addressOf }: Props) {
  const { t } = useTranslation();
  const { calendar, today } = useDates();
  const chosen = calendarPeriodOf(calendar, period, today);
  const [how, setHow] = useState<'calendar' | 'other'>(chosen ? 'calendar' : 'other');

  return (
    <div className={styles.day}>
      <Choice
        label={t('attendanceReports:period.how')}
        value={how}
        onChange={setHow}
        options={[
          { value: 'calendar', label: t('attendanceReports:period.calendar') },
          { value: 'other', label: t('attendanceReports:period.other') },
        ]}
      />
      {how === 'calendar' ? (
        <MonthOrYear chosen={chosen ?? partsOf(calendar, period.from)} addressOf={addressOf} />
      ) : (
        <TwoDays period={period} addressOf={addressOf} />
      )}
      <p className={styles.soft}>{t('attendanceReports:period.explanation')}</p>
    </div>
  );
}

interface MonthOrYearProps {
  chosen: { year: number; month?: number };
  addressOf: Props['addressOf'];
}

function MonthOrYear({ chosen, addressOf }: MonthOrYearProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { calendar, today } = useDates();
  const [error, setError] = useState<string>();
  const yearField = useRef<HTMLInputElement>(null);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const typed = new FormData(event.currentTarget);
    const year = Number(typed.get('year'));
    const refuse = (reason: string) => {
      setError(reason);
      yearField.current?.focus();
    };
    if (!Number.isInteger(year) || year < yearRange.first || year > yearRange.last) {
      return refuse(t('attendanceReports:period.noSuchYear', yearRange));
    }
    const { first, last } = periodOf(calendar, year, Number(typed.get('month')) || undefined);
    if (first > today) return refuse(t('attendanceReports:period.inFuture'));
    setError(undefined);
    void navigate(addressOf({ from: first, to: last < today ? last : today }));
  };

  return (
    <form className={styles.fields} noValidate onSubmit={submit}>
      <SelectField
        label={t('attendanceReports:period.month')}
        name="month"
        defaultValue={chosen.month ?? ''}
        emptyOption={t('attendanceReports:period.wholeYear')}
        options={Array.from({ length: monthsIn(calendar) }, (_, index) => ({
          value: String(index + 1),
          label: t('calendar:field.monthOption', {
            number: index + 1,
            name: t(`calendar:${calendar}.months.${index + 1}`),
          }),
        }))}
      />
      <TextField
        ref={yearField}
        label={t('attendanceReports:period.year')}
        name="year"
        inputMode="numeric"
        autoComplete="off"
        defaultValue={chosen.year}
        hint={t(`calendar:field.typedIn.${calendar}`)}
        error={error}
      />
      <Button type="submit">{t('attendanceReports:period.show')}</Button>
    </form>
  );
}

function TwoDays({ period, addressOf }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { today } = useDates();
  const [from, setFrom] = useState<DateFieldValue>({ date: period.from, precision: 'day' });
  const [to, setTo] = useState<DateFieldValue>({ date: period.to, precision: 'day' });
  const [errors, setErrors] = useState<{ from?: string; to?: string }>({});
  const fromField = useRef<DateFieldHandle>(null);
  const toField = useRef<DateFieldHandle>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const missing = t('attendanceReports:period.missing');
    if (from === undefined || from === 'invalid') {
      setErrors({ from: missing });
      return fromField.current?.focus();
    }
    const refuse = (reason: string) => {
      setErrors({ to: reason });
      toField.current?.focus();
    };
    if (to === undefined || to === 'invalid') return refuse(missing);
    if (to.date > today) return refuse(t('attendanceReports:period.inFuture'));
    if (to.date < from.date) return refuse(t('attendanceReports:period.backwards'));
    void navigate(addressOf({ from: from.date, to: to.date }));
  };

  return (
    <form className={styles.day} noValidate onSubmit={submit}>
      <DateField
        ref={fromField}
        label={t('attendanceReports:period.from')}
        defaultValue={{ date: period.from, precision: 'day' }}
        onChange={(value) => {
          setFrom(value);
          setErrors({});
        }}
        error={errors.from}
      />
      <DateField
        ref={toField}
        label={t('attendanceReports:period.to')}
        defaultValue={{ date: period.to, precision: 'day' }}
        onChange={(value) => {
          setTo(value);
          setErrors({});
        }}
        error={errors.to}
      />
      <div className={styles.actions}>
        <Button type="submit">{t('attendanceReports:period.show')}</Button>
      </div>
    </form>
  );
}
