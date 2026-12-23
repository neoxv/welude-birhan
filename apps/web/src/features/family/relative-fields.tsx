import { useQuery } from '@tanstack/react-query';
import { fullName } from '@wbssms/shared/people';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { IsWrong } from '../../form.ts';
import { listsQuery, useSettingNames } from '../../school.ts';
import { Button } from '../../ui/button.tsx';
import { Choice } from '../../ui/choice.tsx';
import { Failure } from '../../ui/failure.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { useSectionNames } from '../people/people.ts';
import { relativesQuery } from './family.ts';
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
        <PersonSearch name={`${prefix}relative.id`} isWrong={isWrong(`${prefix}relative.id`)} />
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

/** Finds people by name and lets the user choose one. `name` is that of the input with their id. */
function PersonSearch({ name, isWrong }: { name: string; isWrong: boolean }) {
  const { t } = useTranslation();
  const sectionName = useSectionNames();
  const [typed, setTyped] = useState('');
  const [searched, setSearched] = useState('');
  const { data, error, isFetching, refetch } = useQuery(relativesQuery(searched));

  const search = () => {
    const wanted = typed.trim();
    if (wanted.length >= 2) setSearched(wanted);
  };
  return (
    <>
      <div className={styles.search}>
        <TextField
          label={t('family:relative.search')}
          // It is not sent with the form.
          name=""
          autoComplete="off"
          maxLength={100}
          hint={t('family:relative.searchHint')}
          error={isWrong ? t('family:relative.choose') : undefined}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            // Enter would otherwise send the form around it.
            event.preventDefault();
            search();
          }}
        />
        <Button onClick={search}>{t('family:relative.find')}</Button>
      </div>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      <p role="status">
        {isFetching && t('app:loading')}
        {data?.items.length === 0 && t('family:relative.nobody')}
      </p>
      {data && data.items.length > 0 && (
        <fieldset key={searched} className={styles.found}>
          <legend>{t('family:relative.found')}</legend>
          {data.items.map((person) => (
            <label key={person.id}>
              <input type="radio" name={name} value={person.id} />
              <span>
                {fullName(person)}
                <small>
                  {[person.sectionId && sectionName(person.sectionId), ...(person.phones ?? [])]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </span>
            </label>
          ))}
        </fieldset>
      )}
    </>
  );
}
