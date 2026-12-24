import { useQuery } from '@tanstack/react-query';
import { fullName, type Names } from '@wbssms/shared/people';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ZodType } from 'zod';
import { onlyWhenAsked, request } from '../../api.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { peopleKey, useSectionNames } from './people.ts';
import styles from './person-search.module.css';

interface Found extends Names {
  id: string;
  sectionId: string | null;
  memberNumber?: string | null;
  phones?: string[];
}

interface Props {
  /** That of the input with the id of the person who is chosen. */
  name: string;
  /** Where the API finds people by name, and its contract. */
  path: '/relatives/search' | '/linkable-people/search' | `/attendance/${string}/name-search`;
  answer: ZodType<{ items: Found[] }>;
  isWrong: boolean;
}

/** Finds people by name and lets the user choose one. */
export function PersonSearch({ name, path, answer, isWrong }: Props) {
  const { t } = useTranslation();
  const sectionName = useSectionNames();
  const [typed, setTyped] = useState('');
  const [searched, setSearched] = useState('');
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: [...peopleKey, 'search', path, searched],
    queryFn: () => request(answer, 'POST', path, { name: searched }),
    enabled: searched !== '',
    ...onlyWhenAsked,
  });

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
                  {[
                    person.memberNumber,
                    person.sectionId && sectionName(person.sectionId),
                    ...(person.phones ?? []),
                  ]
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
