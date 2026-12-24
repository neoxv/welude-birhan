import { useQuery } from '@tanstack/react-query';
import { Relatives } from '@wbssms/shared/family';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { IsWrong } from '../../form.ts';
import { listsQuery, useSettingNames } from '../../school.ts';
import { Choice } from '../../ui/choice.tsx';
import { Failure } from '../../ui/failure.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { PersonSearch } from '../people/person-search.tsx';
import styles from './family.module.css';

interface Props {
  /** Goes before the name of each input, such as `family.guardian.`. */
  prefix: string;
  isWrong: IsWrong;
  /** Suggests the relationship Guardian, and says what their phone is good for. */
  asGuardian?: boolean;
}

/** A relative, who is new or on record already, and what they are to the person. */
export function RelativeFields({ prefix, isWrong, asGuardian = false }: Props) {
  const { t } = useTranslation();
  const nameOf = useSettingNames();
  const { data, error, refetch } = useQuery(listsQuery);
  const [kind, setKind] = useState<'new' | 'existing'>('new');
  const [relationship, setRelationship] = useState<string>();
  const offered = (data?.lists.relationships ?? []).filter(({ retired }) => !retired);
  const suggested = asGuardian ? offered.find(({ code }) => code === 'guardian')?.id : undefined;

  const name = (field: 'givenName' | 'fatherName' | 'grandfatherName') => (
    <TextField
      label={t(`family:relative.${field}`)}
      name={`${prefix}relative.${field}`}
      autoComplete="off"
      error={isWrong(`${prefix}relative.${field}`) ? t('people:form.nameWrong') : undefined}
    />
  );

  return (
    <div className={styles.part}>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      <Choice
        label={t('family:relative.who')}
        value={kind}
        onChange={setKind}
        options={[
          { value: 'new', label: t('family:relative.new') },
          { value: 'existing', label: t('family:relative.existing') },
        ]}
      />
      <input type="hidden" name={`${prefix}relative.kind`} value={kind} />
      {kind === 'new' ? (
        <>
          <div className={styles.fields}>
            {name('givenName')}
            {name('fatherName')}
            {name('grandfatherName')}
          </div>
          <TextField
            label={t('family:relative.phone')}
            name={`${prefix}relative.phones.0`}
            type="tel"
            autoComplete="off"
            hint={asGuardian ? t('family:relative.phoneHint') : undefined}
            error={isWrong(`${prefix}relative.phones`) ? t('people:form.phoneWrong') : undefined}
          />
        </>
      ) : (
        <PersonSearch
          name={`${prefix}relative.id`}
          path="/relatives/search"
          answer={Relatives}
          isWrong={isWrong(`${prefix}relative.id`)}
        />
      )}
      <SelectField
        label={t('family:relationship')}
        name={`${prefix}relationshipId`}
        emptyOption={t('people:form.choose')}
        options={offered.map((item) => ({
          value: item.id,
          label: nameOf('items.relationships', item),
        }))}
        value={relationship ?? suggested ?? ''}
        onChange={(event) => setRelationship(event.target.value)}
        error={
          isWrong(`${prefix}relationshipId`) ? t('family:relative.relationshipMissing') : undefined
        }
      />
    </div>
  );
}
