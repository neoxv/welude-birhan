import { useQuery } from '@tanstack/react-query';
import { Thresholds } from '@wbssms/shared/settings';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { Page } from '../../ui/page.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { Warning } from '../../ui/warning.tsx';
import { thresholdsQuery, useSettingsChange } from './settings.ts';
import styles from './settings.module.css';

const groups = [
  { title: 'settings:thresholds.security', names: ['failedAttempts', 'idleMinutes'] },
  { title: 'settings:thresholds.attendance', names: ['lateGraceMinutes', 'lockingDays'] },
] as const;

export function ThresholdsPage() {
  const { t } = useTranslation();
  const { data, error, refetch } = useQuery(thresholdsQuery);
  return (
    <Page title={t('settings:thresholds.title')}>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!data && !error && <p>{t('app:loading')}</p>}
      {data && <ThresholdsForm thresholds={data} />}
    </Page>
  );
}

function ThresholdsForm({ thresholds }: { thresholds: Thresholds }) {
  const { t } = useTranslation();
  const [wrong, setWrong] = useState<PropertyKey[]>([]);
  const [done, setDone] = useState<string>();
  const [lockingDays, setLockingDays] = useState<number>();
  const save = useSettingsChange((values: Thresholds) =>
    request(Thresholds, 'PATCH', '/settings/thresholds', values),
  );

  const typedDays = Thresholds.shape.lockingDays.safeParse(lockingDays);
  const unlocks = typedDays.success && typedDays.data > thresholds.lockingDays;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (save.isPending) return;
    const form = event.currentTarget;
    const typed = Object.fromEntries(
      [...new FormData(form)].map(([name, value]) => [name, wholeNumber(String(value))]),
    );
    const values = Thresholds.safeParse(typed);
    const problems = values.success ? [] : values.error.issues.map(({ path }) => path[0]!);
    setDone(undefined);
    setWrong(problems);
    if (!values.success) {
      return form.querySelector<HTMLElement>(`[name="${String(problems[0])}"]`)?.focus();
    }
    save.mutate(values.data, { onSuccess: () => setDone(t('settings:form.saved')) });
  };

  return (
    <form className={styles.form} noValidate onSubmit={submit}>
      <Notice>{done}</Notice>
      {save.error && <Failure error={save.error} />}
      {groups.map(({ title, names }) => (
        <section key={title} className={styles.section}>
          <h2>{t(title)}</h2>
          {names.map((name) => {
            const { minValue: first, maxValue: last } = Thresholds.shape[name];
            const range = t('settings:thresholds.range', { first, last });
            return (
              <TextField
                key={name}
                label={t(`settings:thresholds.${name}`)}
                name={name}
                inputMode="numeric"
                autoComplete="off"
                defaultValue={thresholds[name]}
                hint={range}
                error={wrong.includes(name) ? range : undefined}
                onChange={
                  name === 'lockingDays'
                    ? ({ target }) => setLockingDays(wholeNumber(target.value))
                    : undefined
                }
              />
            );
          })}
        </section>
      ))}
      <div aria-live="polite">
        {unlocks && (
          <Warning>
            <p>{t('settings:thresholds.unlocks', { days: lockingDays })}</p>
          </Warning>
        )}
      </div>
      <Button type="submit" look="main" busy={save.isPending}>
        {t('settings:form.save')}
      </Button>
    </form>
  );
}

/** Undefined for anything but digits, which `Number` would read as 0 or as another number. */
const wholeNumber = (typed: string) =>
  /^\d+$/.test(typed.trim()) ? Number(typed.trim()) : undefined;
