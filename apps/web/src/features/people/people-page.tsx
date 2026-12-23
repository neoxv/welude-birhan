import { useQuery } from '@tanstack/react-query';
import { fullName, type People } from '@wbssms/shared/people';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { Failure } from '../../ui/failure.tsx';
import { Page } from '../../ui/page.tsx';
import { Table } from '../../ui/table.tsx';
import { IncompleteMark } from '../family/missing.tsx';
import { useAccess } from '../identity/session.ts';
import { peopleQuery, useSectionNames } from './people.ts';
import styles from './people.module.css';

/** The register of people, as far as the user may see it. */
export function PeoplePage() {
  const { t, i18n } = useTranslation();
  const access = useAccess();
  const sectionName = useSectionNames();
  const [parameters] = useSearchParams();
  const page = Math.max(1, Math.trunc(Number(parameters.get('page'))) || 1);
  const { data, error, refetch } = useQuery(peopleQuery(page));

  const sections = access.sections('basic_details.view');
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <Page
      title={t('people:list.title')}
      actions={
        access.mayAnywhere('people.register') && (
          <Link to="/members/new">{t('people:register.title')}</Link>
        )
      }
    >
      {sections !== 'all' && (
        <p>
          {t('people:list.onlySections', {
            sections: new Intl.ListFormat(i18n.language).format(sections.map(sectionName)),
          })}
        </p>
      )}
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      <p role="status">
        {!data && !error && t('app:loading')}
        {data &&
          (data.total === 0
            ? t('people:list.empty')
            : t('people:list.count', { count: data.total }))}
      </p>
      {data && data.items.length > 0 && (
        <Table
          name={t('people:list.title')}
          rows={data.items}
          rowKey={({ id }) => id}
          columns={[
            {
              label: t('people:fields.name'),
              cell: (person) => <Link to={`/members/${person.id}`}>{fullName(person)}</Link>,
            },
            {
              label: t('membership:fields.memberNumber'),
              cell: ({ memberNumber }) => memberNumber,
            },
            {
              label: t('people:fields.sectionId'),
              cell: ({ sectionId, isLearner }) => {
                if (sectionId) return sectionName(sectionId);
                return isLearner ? t('people:section.none') : t('people:section.notNeeded');
              },
            },
            {
              label: t('people:list.standing'),
              cell: ({ isLearner, category }) =>
                category
                  ? t(`membership:categories.${category}`)
                  : isLearner && t('people:learner'),
            },
            {
              label: t('membership:fields.status'),
              cell: ({ status }) => status && t(`membership:statuses.${status}`),
            },
            ...(access.mayAnywhere('personal_details.view')
              ? [
                  {
                    label: t('people:list.profile'),
                    cell: ({ isIncomplete }: People['items'][number]) =>
                      isIncomplete && <IncompleteMark />,
                  },
                ]
              : []),
          ]}
        />
      )}
      {(pages > 1 || page > 1) && (
        <nav aria-label={t('people:list.pages')} className={styles.pages}>
          {page > 1 && <Link to={`?page=${page - 1}`}>{t('people:list.previous')}</Link>}
          <span>{t('people:list.page', { page, pages })}</span>
          {page < pages && <Link to={`?page=${page + 1}`}>{t('people:list.next')}</Link>}
        </nav>
      )}
    </Page>
  );
}
