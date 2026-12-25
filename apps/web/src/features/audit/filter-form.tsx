import { useQueryClient } from '@tanstack/react-query';
import type { AuditFilters, AuditSearch } from '@wbssms/shared/audit';
import { IsoDate } from '@wbssms/shared/calendar';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { Button } from '../../ui/button.tsx';
import { DateField, type DateFieldHandle, type DateFieldValue } from '../../ui/date-field.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { addressOf, auditLogKey, useAuditTexts } from './audit-log.ts';
import styles from './audit-log.module.css';

interface Props {
  /** The search that is shown now. */
  filters: AuditSearch;
  choices: AuditFilters;
}

const typed = ['userId', 'person', 'recordType', 'recordId', 'action'] as const;

export function FilterForm({ filters, choices }: Props) {
  const { t, i18n } = useTranslation();
  const texts = useAuditTexts();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [from, setFrom] = useState(() => fullDate(filters.from));
  const [to, setTo] = useState(() => fullDate(filters.to));
  const fromField = useRef<DateFieldHandle>(null);
  const toField = useRef<DateFieldHandle>(null);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (from === 'invalid') return fromField.current?.focus();
    if (to === 'invalid') return toField.current?.focus();
    const form = new FormData(event.currentTarget);
    const search: AuditSearch = { ...(from && { from: from.date }), ...(to && { to: to.date }) };
    for (const name of typed) {
      const value = String(form.get(name)).trim();
      if (value) search[name] = value;
    }
    void navigate(addressOf(search));
    // The same search again finds what has been added since.
    void queryClient.invalidateQueries({ queryKey: auditLogKey });
  };

  /**
   * The choices are what the log has. What the address asks for is one as well, although nothing of
   * the kind has happened yet: searching again would otherwise search for everything.
   */
  const options = (names: string[], asked: string | undefined, label: (name: string) => string) =>
    [...new Set([...names, ...(asked ? [asked] : [])])]
      .map((value) => ({ value, label: label(value) }))
      .sort((a, b) => a.label.localeCompare(b.label, i18n.language));

  return (
    <form
      className={styles.filters}
      aria-label={t('audit:filters.title')}
      noValidate
      onSubmit={submit}
    >
      <div className={styles.fields}>
        <SelectField
          label={t('audit:filters.user')}
          name="userId"
          defaultValue={filters.userId}
          emptyOption={t('audit:filters.allUsers')}
          options={choices.users.map(({ id, username }) => ({ value: id, label: username }))}
          hint={t('audit:filters.userHint')}
        />
        <TextField
          label={t('audit:filters.person')}
          name="person"
          defaultValue={filters.person}
          autoComplete="off"
          hint={t('audit:filters.personHint')}
        />
        <SelectField
          label={t('audit:filters.action')}
          name="action"
          defaultValue={filters.action}
          emptyOption={t('audit:filters.allActions')}
          options={options(choices.actions, filters.action, texts.action)}
        />
        <SelectField
          label={t('audit:filters.recordType')}
          name="recordType"
          defaultValue={filters.recordType}
          emptyOption={t('audit:filters.allRecordTypes')}
          options={options(choices.recordTypes, filters.recordType, texts.recordType)}
        />
        <TextField
          label={t('audit:filters.recordId')}
          name="recordId"
          defaultValue={filters.recordId}
          autoComplete="off"
          hint={t('audit:filters.recordIdHint')}
        />
      </div>
      <div className={styles.dates}>
        <DateField
          ref={fromField}
          label={t('audit:filters.from')}
          defaultValue={from === 'invalid' ? undefined : from}
          onChange={setFrom}
          hint={t('audit:filters.fromHint')}
        />
        <DateField
          ref={toField}
          label={t('audit:filters.to')}
          defaultValue={to === 'invalid' ? undefined : to}
          onChange={setTo}
          hint={t('audit:filters.toHint')}
        />
      </div>
      <div className={styles.actions}>
        <Button type="submit" look="main">
          {t('audit:filters.submit')}
        </Button>
        <Link to="/audit">{t('audit:filters.clear')}</Link>
      </div>
    </form>
  );
}

/** Leaves the field empty for a date that does not exist, which only a changed address can hold. */
const fullDate = (date: string | undefined): DateFieldValue =>
  IsoDate.safeParse(date).success ? { date: date!, precision: 'day' } : undefined;
