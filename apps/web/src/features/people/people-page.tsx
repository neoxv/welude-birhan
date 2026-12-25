import { useQuery } from '@tanstack/react-query';
import { fullName, type People } from '@wbssms/shared/people';
import { type KeyboardEvent, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { listsQuery, sectionsQuery } from '../../school.ts';
import { ButtonLink } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Icon } from '../../ui/icon.tsx';
import { Page } from '../../ui/page.tsx';
import { Pages } from '../../ui/pages.tsx';
import { Table } from '../../ui/table.tsx';
import { IncompleteMark } from '../family/missing.tsx';
import { useAccess } from '../identity/session.ts';
import { useSectionNames } from './people.ts';
import { StatusBadge } from './status-badge.tsx';
import styles from './people.module.css';
import { addressOf, searchQuery, useSearchAddress } from './search/people-search.ts';
import { OnlySections } from './only-sections.tsx';
import { ActiveFilters, SearchForm } from './search/search-form.tsx';

/** The register of people, as far as the user may see it. */
export function PeoplePage() {
  const { t } = useTranslation();
  const access = useAccess();
  const sectionName = useSectionNames();
  const { search, page } = useSearchAddress();
  const { data, error, refetch, isPlaceholderData } = useQuery(searchQuery({ ...search, page }));
  const sectionList = useQuery(sectionsQuery);
  const lists = useQuery(listsQuery);
  const textField = useRef<HTMLInputElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const results = useRef<HTMLDivElement>(null);

  const sections = access.sections('basic_details.view');
  const choices = sectionList.data &&
    lists.data && {
      sections: sectionList.data.items.filter(
        ({ id }) => sections === 'all' || sections.includes(id),
      ),
      lists: lists.data.lists,
    };
  const isLoading = !error && (!data || isPlaceholderData);
  const shown = isLoading || error ? undefined : data;
  const isSearch = Object.keys(search).length > 0;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  /** The arrows go from the search to the people found, and from one to the next. */
  const move = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const links = [...results.current!.querySelectorAll<HTMLElement>('tbody th a')];
    const stops = [textField.current!, ...links];
    const at = stops.indexOf(event.target as HTMLElement);
    const next = stops[at + (event.key === 'ArrowDown' ? 1 : -1)];
    if (at === -1 || !next) return;
    event.preventDefault();
    next.focus();
  };

  return (
    <Page
      title={t('people:list.title')}
      actions={
        access.mayAnywhere('people.register') && (
          <ButtonLink look="main" to="/members/new">
            <Icon name="add" />
            {t('people:register.title')}
          </ButtonLink>
        )
      }
    >
      <OnlySections sections={sections} />
      {(sectionList.error ?? lists.error) && (
        <Failure
          error={sectionList.error ?? lists.error}
          onRetry={() => void Promise.all([sectionList.refetch(), lists.refetch()])}
        />
      )}
      {choices && (
        <div ref={results} className={styles.results} onKeyDown={move}>
          <SearchForm search={search} choices={choices} textField={textField} />
          <ActiveFilters
            search={search}
            choices={choices}
            onRemove={() => status.current?.focus()}
          />
          {error && <Failure error={error} onRetry={() => void refetch()} />}
          <p role="status" ref={status} tabIndex={-1}>
            {isLoading && t('app:loading')}
            {shown &&
              (shown.total > 0
                ? t('people:list.count', { count: shown.total })
                : t(isSearch ? 'people:search.nobody' : 'people:list.empty'))}
          </p>
          {data && data.items.length > 0 && (
            <Table
              name={t('people:list.title')}
              stacked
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
                  cell: ({ isLearner, isFormerLearner, category }) => {
                    if (category) return t(`membership:categories.${category}`);
                    if (isFormerLearner) return t('people:formerLearner');
                    return isLearner && t('people:learner');
                  },
                },
                {
                  label: t('membership:fields.status'),
                  cell: ({ status }) => status && <StatusBadge status={status} />,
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
          <Pages page={page} pages={pages} addressOf={(other) => addressOf(search, other)} />
        </div>
      )}
    </Page>
  );
}
