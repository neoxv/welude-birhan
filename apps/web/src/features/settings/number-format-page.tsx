import { useQuery } from '@tanstack/react-query';
import { toEthiopian } from '@wbssms/shared/calendar';
import { MemberNumberFormat, writeMemberNumber } from '@wbssms/shared/settings';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { sectionsQuery, useSettingNames } from '../../school.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { Page } from '../../ui/page.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { numberFormatQuery, useSettingsChange } from './settings.ts';
import styles from './settings.module.css';

const digits = MemberNumberFormat.shape.sequenceDigits;
const lengths = Array.from(
  { length: digits.maxValue! - digits.minValue! + 1 },
  (_, index) => digits.minValue! + index,
);

/** How Member Numbers issued from now on are written, with an example that follows the choices. */
export function NumberFormatPage() {
  const { t } = useTranslation();
  const { data, error, refetch } = useQuery(numberFormatQuery);
  return (
    <Page title={t('settings:numberFormat.title')}>
      <p>{t('settings:numberFormat.explanation')}</p>
      <p>{t('settings:numberFormat.fixed')}</p>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!data && !error && <p>{t('app:loading')}</p>}
      {data && <FormatForm present={data} />}
    </Page>
  );
}

function FormatForm({ present }: { present: MemberNumberFormat }) {
  const { t } = useTranslation();
  const { today } = useDates();
  const nameOf = useSettingNames();
  const { data } = useQuery(sectionsQuery);
  const [format, setFormat] = useState(present);
  const [done, setDone] = useState<string>();
  const save = useSettingsChange((values: MemberNumberFormat) =>
    request(MemberNumberFormat, 'PATCH', '/settings/member-number-format', values),
  );
  const [section] = data?.items ?? [];

  const choose = (change: Partial<MemberNumberFormat>) => {
    setDone(undefined);
    setFormat({ ...format, ...change });
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (save.isPending) return;
    setDone(undefined);
    save.mutate(format, { onSuccess: () => setDone(t('settings:form.saved')) });
  };

  return (
    <form className={styles.form} noValidate onSubmit={submit}>
      <Notice>{done}</Notice>
      {save.error && <Failure error={save.error} />}
      <SelectField
        label={t('settings:numberFormat.separator')}
        name="separator"
        options={MemberNumberFormat.shape.separator.options.map((value) => ({
          value,
          label: t(`settings:numberFormat.separators.${value}`),
        }))}
        value={format.separator}
        onChange={(event) =>
          choose({ separator: MemberNumberFormat.shape.separator.parse(event.target.value) })
        }
      />
      <SelectField
        label={t('settings:numberFormat.sequenceDigits')}
        name="sequenceDigits"
        options={lengths.map((length) => ({
          value: String(length),
          label: t('settings:numberFormat.digits', { count: length, most: '9'.repeat(length) }),
        }))}
        value={String(format.sequenceDigits)}
        onChange={(event) => choose({ sequenceDigits: Number(event.target.value) })}
      />
      {section && (
        <p aria-live="polite">
          {t('settings:numberFormat.example', { section: nameOf('sections', section) })}{' '}
          <strong>
            {writeMemberNumber(
              { letter: section.letter, year: toEthiopian(today).year, sequence: 1 },
              format,
            )}
          </strong>
        </p>
      )}
      <Button type="submit" look="main" busy={save.isPending}>
        {t('settings:form.save')}
      </Button>
    </form>
  );
}
