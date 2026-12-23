import { ConsentMethod } from '@wbssms/shared/people';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { IsWrong } from '../../form.ts';
import { DateField, type DateFieldValue } from '../../ui/date-field.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import styles from './family.module.css';

interface Props {
  /** Goes before the name of each input, such as `family.consent.`. */
  prefix: string;
  isWrong: IsWrong;
  /** Whether both may be left empty. */
  canWait?: boolean;
}

/** How and when a guardian gave consent. */
export function ConsentFields({ prefix, isWrong, canWait = false }: Props) {
  const { t } = useTranslation();
  const [givenOn, setGivenOn] = useState<DateFieldValue>();
  return (
    <div className={styles.part}>
      <SelectField
        label={t('family:consent.method')}
        name={`${prefix}method`}
        emptyOption={canWait ? t('family:consent.notYet') : t('people:form.choose')}
        options={ConsentMethod.options.map((method) => ({
          value: method,
          label: t(`family:methods.${method}`),
        }))}
        error={isWrong(`${prefix}method`) ? t('family:consent.methodMissing') : undefined}
      />
      <DateField
        label={t('family:consent.givenOn')}
        onChange={setGivenOn}
        error={isWrong(`${prefix}givenOn`) ? t('family:consent.givenOnMissing') : undefined}
      />
      {/* What is not a date is sent as it is, so that it is found wrong and not left out. */}
      {givenOn && (
        <input
          type="hidden"
          name={`${prefix}givenOn`}
          value={givenOn === 'invalid' ? givenOn : givenOn.date}
        />
      )}
    </div>
  );
}
