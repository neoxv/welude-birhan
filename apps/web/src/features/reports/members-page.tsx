import { useQuery } from '@tanstack/react-query';
import { fullName } from '@wbssms/shared/people';
import { ReportFormat, SummaryFormat } from '@wbssms/shared/reports';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useDates } from '../../dates.ts';
import { listsQuery, sectionsQuery } from '../../school.ts';
import { CheckField } from '../../ui/check-field.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Page } from '../../ui/page.tsx';
import { Pages } from '../../ui/pages.tsx';
import { Table } from '../../ui/table.tsx';
import { useAccess } from '../identity/session.ts';
import { useSectionNames } from '../people/people.ts';
import { useSearchAddress } from '../people/search/people-search.ts';
import { ActiveFilters, SearchForm } from '../people/search/search-form.tsx';
import { DayForm } from './day-form.tsx';
import { listQuery, memberReportAddress, summaryQuery, useDayInAddress } from './reports.ts';
import { SaveFiles } from './save-files.tsx';
import { SummaryTables } from './summary-tables.tsx';
import styles from './reports.module.css';

/** Who belongs to the school, as a summary and as a list, with the search of the register. */
export function MembersPage() {
  const { t, i18n } = useTranslation();
  const access = useAccess();
  const { today } = useDates();
  const sectionName = useSectionNames();
  const { search, page } = useSearchAddress();
  const day = useDayInAddress();
  const summary = useQuery(summaryQuery({ search, day }));
  const list = useQuery(listQuery({ search, day, page }));
  const sectionList = useQuery(sectionsQuery);
  const lists = useQuery(listsQuery);
  const [withPersonalDetails, setWithPersonalDetails] = useState(false);
  const textField = useRef<HTMLInputElement>(null);
  const status = useRef<HTMLParagraphElement>(null);

  const sections = access.sections('reports.view');
  const choices = sectionList.data &&
    lists.data && {
      sections: sectionList.data.items.filter(
        ({ id }) => sections === 'all' || sections.includes(id),
      ),
      lists: lists.data.lists,
    };
  const pastDay = day === today ? undefined : day;
  const addressOf = (other: typeof search, at?: number) => memberReportAddress(other, pastDay, at);
  const error = summary.error ?? list.error ?? sectionList.error ?? lists.error;
  // Nothing below the search before the search is there, which would push it away.
  const isLoading =
    !choices || !summary.data || !list.data || summary.isPlaceholderData || list.isPlaceholderData;
  // Someone who was in the user's Section on a past day may be in another today, whose people the
  // user cannot open.
  const mayOpen = sections === 'all' || !pastDay;

  return (
    <Page title={t('reports:members.title')}>
      {sections !== 'all' && (
        <p>
          {t('reports:members.sections', {
            sections: new Intl.ListFormat(i18n.language).format(sections.map(sectionName)),
          })}
        </p>
      )}
      <DayForm key={day} day={day} addressOf={(other) => memberReportAddress(search, other)} />
      {choices && (
        <>
          <SearchForm
            search={search}
            choices={choices}
            textField={textField}
            addressOf={addressOf}
            ageHint={t('reports:day.ageHint')}
          />
          <ActiveFilters
            search={search}
            choices={choices}
            addressOf={addressOf}
            onRemove={() => status.current?.focus()}
          />
        </>
      )}
      {error && (
        <Failure
          error={error}
          onRetry={() =>
            void Promise.all(
              [summary, list, sectionList, lists]
                .filter((query) => query.isError)
                .map((query) => query.refetch()),
            )
          }
        />
      )}
      <p role="status" ref={status} tabIndex={-1}>
        {isLoading
          ? !error && t('app:loading')
          : t('reports:list.count', { count: list.data.total })}
      </p>
      {!isLoading && !error && list.data.total === 0 && (
        <p>{t(Object.keys(search).length === 0 ? 'reports:day.empty' : 'reports:list.none')}</p>
      )}
      {!isLoading && !error && list.data.total > 0 && (
        <>
          <section className={styles.part}>
            <h2>{t('reports:summary.title')}</h2>
            <SummaryTables summary={summary.data} />
            <p>{t('reports:members.notCounted')}</p>
          </section>
          <SaveFiles
            reports={[
              {
                name: t('reports:save.summary'),
                formats: SummaryFormat.options,
                path: '/reports/members/summary/file',
                asked: { search, day },
              },
              {
                name: t('reports:save.list'),
                formats: ReportFormat.options,
                path: '/reports/members/list/file',
                asked: { search, day, withPersonalDetails },
              },
            ]}
          >
            {access.mayAnywhere('personal_details.view') && (
              <CheckField
                label={t('reports:save.withPersonalDetails')}
                checked={withPersonalDetails}
                onChange={(event) => setWithPersonalDetails(event.target.checked)}
              />
            )}
          </SaveFiles>
          <section className={styles.part}>
            <h2>{t('reports:list.title')}</h2>
            <Table
              name={t('reports:names.member_list')}
              stacked
              rows={list.data.items}
              rowKey={({ id }) => id}
              columns={[
                {
                  label: t('people:fields.name'),
                  cell: (person) =>
                    mayOpen ? (
                      <Link to={`/members/${person.id}`}>{fullName(person)}</Link>
                    ) : (
                      fullName(person)
                    ),
                },
                {
                  label: t('membership:fields.memberNumber'),
                  cell: ({ memberNumber }) => memberNumber,
                },
                {
                  label: t('people:fields.sectionId'),
                  cell: ({ sectionId }) =>
                    sectionId ? sectionName(sectionId) : t('reports:summary.noSection'),
                },
                {
                  label: t('membership:fields.category'),
                  cell: ({ category }) =>
                    category ? t(`membership:categories.${category}`) : t('people:learner'),
                },
                {
                  label: t('membership:fields.status'),
                  cell: ({ status: held }) => held && t(`membership:statuses.${held}`),
                },
              ]}
            />

            <Pages
              page={page}
              pages={Math.max(1, Math.ceil(list.data.total / list.data.pageSize))}
              addressOf={(other) => addressOf(search, other)}
            />
          </section>
        </>
      )}
    </Page>
  );
}
