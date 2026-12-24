import { useQuery } from '@tanstack/react-query';
import type { ListName } from '@wbssms/shared/settings';
import { useTranslation } from 'react-i18next';
import { listsQuery, useSettingNames } from '../../../school.ts';
import { Choices } from '../../../ui/choices.tsx';
import { Failure } from '../../../ui/failure.tsx';
import { Foldable } from '../../../ui/foldable.tsx';
import { SelectField } from '../../../ui/select-field.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import type { PartProps } from './draft.ts';
import styles from './register.module.css';

/** Education and work, which can wait. */
export function WorkFields({ isWrong }: PartProps) {
  const { t } = useTranslation();
  const nameOf = useSettingNames();
  const { data, error, refetch } = useQuery(listsQuery);

  const offered = (list: ListName) =>
    (data?.lists[list] ?? [])
      .filter(({ retired }) => !retired)
      .map((item) => ({ value: item.id, label: nameOf(`items.${list}`, item) }));
  const choice = (field: 'educationLevelId' | 'occupationId' | 'employmentId', list: ListName) => (
    <SelectField
      label={t(`people:fields.${field}`)}
      name={`work.${field}`}
      emptyOption={t('people:form.unknown')}
      options={offered(list)}
    />
  );

  return (
    <Foldable title={t('people:form.work')}>
      <div className={styles.part}>
        {error && <Failure error={error} onRetry={() => void refetch()} />}
        <div className={styles.fields}>
          {choice('educationLevelId', 'education_levels')}
          <TextField
            label={t('people:fields.fieldOfStudy')}
            name="work.fieldOfStudy"
            autoComplete="off"
            error={isWrong('work.fieldOfStudy') ? t('people:form.textWrong') : undefined}
          />
          {choice('occupationId', 'occupations')}
          {choice('employmentId', 'employment')}
        </div>
        <Choices legend={t('people:fields.skillIds')}>
          <div>
            {offered('skills').map(({ value, label }) => (
              <label key={value}>
                <input type="checkbox" name="work.skillIds[]" value={value} />
                {label}
              </label>
            ))}
          </div>
        </Choices>
      </div>
    </Foldable>
  );
}
