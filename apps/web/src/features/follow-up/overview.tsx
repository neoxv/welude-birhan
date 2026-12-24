import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Failure } from '../../ui/failure.tsx';
import { followUpQuery } from './follow-up.ts';
import styles from './follow-up.module.css';
import { type FollowUpList, FollowUpTable, useFollowUpLists } from './lists.tsx';

const SHOWN = 5;

/** For the home page: the beginning of each list that the user acts on, and how long it is. */
export function FollowUpOverview() {
  const lists = useFollowUpLists();
  if (lists.length === 0) return null;
  return (
    <div className={styles.overview}>
      {lists.map((list) => (
        <Beginning key={list.path} list={list} />
      ))}
    </div>
  );
}

function Beginning({ list }: { list: FollowUpList }) {
  const { t } = useTranslation();
  const { data, error, refetch } = useQuery(followUpQuery(list.path, 1));
  const id = `follow-up-${list.path}`;
  return (
    <section className={styles.list} aria-labelledby={id}>
      <h2 id={id}>{t(list.title)}</h2>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!data && !error && <p>{t('app:loading')}</p>}
      {data?.total === 0 && <p>{t('followUp:empty')}</p>}
      {data && data.total > 0 && (
        <>
          <FollowUpTable list={list} rows={data.items.slice(0, SHOWN)} />
          <Link className={styles.all} to={`/follow-up/${list.path}`}>
            {t('followUp:showAll', { count: data.total })}
          </Link>
        </>
      )}
    </section>
  );
}
