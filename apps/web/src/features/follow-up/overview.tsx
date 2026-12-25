import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ButtonLink } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { followUpQuery, useAllAnswered } from './follow-up.ts';
import styles from './follow-up.module.css';
import { type FollowUpList, FollowUpTable, useFollowUpLists } from './lists.tsx';

const SHOWN = 5;

/** For the home page: the beginning of each list that the user acts on, and how long it is. */
export function FollowUpOverview() {
  const lists = useFollowUpLists();
  const isReady = useAllAnswered(lists.map(({ path }) => path));
  if (lists.length === 0) return null;
  return (
    <div className={styles.overview}>
      {lists.map((list) => (
        <Beginning key={list.path} list={list} isReady={isReady} />
      ))}
    </div>
  );
}

/** Every list waits for the others, because a longer one above it would push it away. */
function Beginning({ list, isReady }: { list: FollowUpList; isReady: boolean }) {
  const { t } = useTranslation();
  const { data, error, refetch } = useQuery(followUpQuery(list.path, 1));
  const shown = isReady ? data : undefined;
  const id = `follow-up-${list.path}`;
  return (
    <section className={styles.list} aria-labelledby={id}>
      <h2 id={id}>{t(list.title)}</h2>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!shown && !error && <p>{t('app:loading')}</p>}
      {shown?.total === 0 && <p>{t('followUp:empty')}</p>}
      {shown && shown.total > 0 && (
        <>
          <FollowUpTable list={list} rows={shown.items.slice(0, SHOWN)} />
          <div>
            <ButtonLink to={`/follow-up/${list.path}`}>
              {t('followUp:showAll', { count: shown.total })}
            </ButtonLink>
          </div>
        </>
      )}
    </section>
  );
}
