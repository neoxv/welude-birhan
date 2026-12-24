import type { IsoDate } from '@wbssms/shared/calendar';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, type To, useNavigate } from 'react-router';
import { useDates } from '../../dates.ts';
import { Button } from '../../ui/button.tsx';
import { DateField, type DateFieldHandle, type DateFieldValue } from '../../ui/date-field.tsx';
import styles from './reports.module.css';

interface Props {
  day: IsoDate;
  /** Where the report on another day is, or on today without one. */
  addressOf: (day?: IsoDate) => To;
}

/** Asks for the day of a report. Give it the day as its `key`, so that it follows the address. */
export function DayForm({ day, addressOf }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { today } = useDates();
  const field = useRef<DateFieldHandle>(null);
  const [value, setValue] = useState<DateFieldValue>({ date: day, precision: 'day' });
  const [isWrong, setIsWrong] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (value === 'invalid') return field.current?.focus();
    if (value && value.date > today) {
      setIsWrong(true);
      return field.current?.focus();
    }
    void navigate(addressOf(value && value.date < today ? value.date : undefined));
  };

  return (
    <form className={styles.day} noValidate onSubmit={submit}>
      <DateField
        ref={field}
        label={t('reports:day.label')}
        defaultValue={{ date: day, precision: 'day' }}
        onChange={(next) => {
          setValue(next);
          setIsWrong(false);
        }}
        hint={t('reports:day.hint')}
        error={isWrong ? t('reports:day.inFuture') : undefined}
      />
      <div className={styles.actions}>
        <Button type="submit">{t('reports:day.show')}</Button>
        {day !== today && <Link to={addressOf()}>{t('reports:day.today')}</Link>}
      </div>
    </form>
  );
}
