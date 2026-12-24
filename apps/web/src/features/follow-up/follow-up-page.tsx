import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams, useSearchParams } from 'react-router';
import { NotFoundPage } from '../../app/not-found-page.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { Page } from '../../ui/page.tsx';
import { Pages } from '../../ui/pages.tsx';
import { Tabs } from '../../ui/tabs.tsx';
import { useAccess } from '../identity/session.ts';
import { useSectionNames } from '../people/people.ts';
import { followUpQuery, useCounts } from './follow-up.ts';
import styles from './follow-up.module.css';
import { type FollowUpList, FollowUpTable, useFollowUpLists } from './lists.tsx';

/** One tab for each list that the user acts on. The first one opens by itself. */
export function FollowUpPage() {
  const { t } = useTranslation();
  const { list: path } = useParams();
  const lists = useFollowUpLists();
  const counts = useCounts(lists.map((list) => list.path));
  const open = path ? lists.find((list) => list.path === path) : lists[0];
  if (!open) return <NotFoundPage />;

  return (
    <Page title={t('followUp:title')}>
      <Tabs
        name={t('followUp:tabs')}
        tabs={lists.map((list, index) => {
          // The dots keep the place of the number, so that no tab moves when it comes.
          const number = counts[index] ?? '…';
          return {
            to: `/follow-up/${list.path}`,
            label: t('followUp:tab', { title: t(list.title), number }),
            isOpen: list === open,
          };
        })}
      />
      <OpenList key={open.path} list={open} />
    </Page>
  );
}

function OpenList({ list }: { list: FollowUpList }) {
  const { t, i18n } = useTranslation();
  const access = useAccess();
  const sectionName = useSectionNames();
  const [parameters] = useSearchParams();
  const page = Math.max(1, Math.trunc(Number(parameters.get('page'))) || 1);
  const { data, error, refetch } = useQuery(followUpQuery(list.path, page));
  const [done, setDone] = useState<string>();
  const status = useRef<HTMLParagraphElement>(null);
  const sections = access.sections(list.needs);

  return (
    <section className={styles.list} aria-labelledby="list">
      <h2 id="list">{t(list.title)}</h2>
      <p>{t(list.explanation)}</p>
      {sections !== 'all' && (
        <p>
          {t('followUp:onlySections', {
            sections: new Intl.ListFormat(i18n.language).format(sections.map(sectionName)),
          })}
        </p>
      )}
      <Notice>{done}</Notice>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      <p role="status" ref={status} tabIndex={-1}>
        {!data && !error && t('app:loading')}
        {data &&
          (data.total === 0 ? t('followUp:empty') : t('followUp:count', { count: data.total }))}
      </p>
      {data && (
        <FollowUpTable
          list={list}
          rows={data.items}
          onDone={(message) => {
            setDone(message);
            // The button that was pressed goes away with its row.
            status.current?.focus();
          }}
        />
      )}
      <Pages
        page={page}
        pages={data ? Math.ceil(data.total / data.pageSize) : 1}
        addressOf={(other) => `?page=${other}`}
      />
    </section>
  );
}
