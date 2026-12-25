import { useQuery } from '@tanstack/react-query';
import { type CardHolder, MAX_CARDS_IN_FILE } from '@wbssms/shared/cards';
import { fullName } from '@wbssms/shared/people';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { sectionsQuery, useSettingNames } from '../../school.ts';
import { Button } from '../../ui/button.tsx';
import { CheckField } from '../../ui/check-field.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { Page } from '../../ui/page.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { Table } from '../../ui/table.tsx';
import { useAccess } from '../identity/session.ts';
import { CardPreview } from './card-preview.tsx';
import { cardHoldersQuery, useCodeState, usePrintCards } from './cards.ts';
import styles from './cards.module.css';

/** Prints the cards of a Section, or of some of its people. */
export function CardsPage() {
  const { t } = useTranslation();
  const access = useAccess();
  const nameOf = useSettingNames();
  const [parameters, setParameters] = useSearchParams();
  const { data, error, refetch } = useQuery(sectionsQuery);

  const allowed = access.sections('cards.manage');
  const sections = (data?.items ?? []).filter(
    ({ id }) => allowed === 'all' || allowed.includes(id),
  );
  const chosen = sections.length === 1 ? sections[0]!.id : parameters.get('section');
  const section = sections.find(({ id }) => id === chosen);

  return (
    <Page title={t('cards:title')}>
      <p>{t('cards:explanation')}</p>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      <SelectField
        label={t('people:fields.sectionId')}
        name="section"
        {...(sections.length !== 1 && { emptyOption: t('cards:chooseSection') })}
        options={sections.map((each) => ({ value: each.id, label: nameOf('sections', each) }))}
        value={section?.id ?? ''}
        onChange={(event) =>
          setParameters(event.target.value ? { section: event.target.value } : {}, {
            replace: true,
          })
        }
      />
      {section && (
        <SectionCards
          key={section.id}
          sectionId={section.id}
          sectionName={nameOf('sections', section)}
        />
      )}
    </Page>
  );
}

function SectionCards({ sectionId, sectionName }: { sectionId: string; sectionName: string }) {
  const { t } = useTranslation();
  const { data, error, refetch } = useQuery(cardHoldersQuery(sectionId));
  if (error) return <Failure error={error} onRetry={() => void refetch()} />;
  if (!data) return <p>{t('app:loading')}</p>;
  if (data.items.length === 0) return <p>{t('cards:empty')}</p>;
  return <Choice people={data.items} sectionName={sectionName} />;
}

function Choice({ people, sectionName }: { people: CardHolder[]; sectionName: string }) {
  const { t } = useTranslation();
  const stateOf = useCodeState();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [done, setDone] = useState<string>();
  const print = usePrintCards();

  // In the order of the list, and without anyone who has left it in the meantime.
  const selected = people.filter(({ id }) => chosen.has(id));
  const files = [];
  for (let from = 0; from < selected.length; from += MAX_CARDS_IN_FILE) {
    files.push({ from: from + 1, people: selected.slice(from, from + MAX_CARDS_IN_FILE) });
  }
  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosen(next);
  };

  return (
    <>
      <div className={styles.actions}>
        <Button onClick={() => setChosen(new Set(people.map(({ id }) => id)))}>
          {t('cards:selectAll')}
        </Button>
        <Button onClick={() => setChosen(new Set())}>{t('cards:selectNone')}</Button>
        <span role="status">{t('cards:selected', { count: selected.length })}</span>
        {files.map((file) => (
          <Button
            key={file.from}
            look="main"
            busy={print.isPending}
            onClick={() => {
              setDone(undefined);
              print.mutate(
                file.people.map(({ id }) => id),
                { onSuccess: () => setDone(t('cards:printed', { count: file.people.length })) },
              );
            }}
          >
            {files.length === 1
              ? t('cards:print')
              : t('cards:printPart', { from: file.from, to: file.from + file.people.length - 1 })}
          </Button>
        ))}
      </div>
      {files.length > 1 && <p>{t('cards:parts', { most: MAX_CARDS_IN_FILE })}</p>}
      <Notice>{done}</Notice>
      {print.error && <Failure error={print.error} />}
      {selected.length > 0 && <p>{t('cards:secret')}</p>}
      <div className={styles.columns}>
        <Table
          name={t('cards:title')}
          stacked
          rows={people}
          rowKey={({ id }) => id}
          columns={[
            {
              label: t('people:fields.name'),
              cell: (person) => (
                <CheckField
                  label={fullName(person)}
                  checked={chosen.has(person.id)}
                  onChange={() => toggle(person.id)}
                />
              ),
            },
            {
              label: t('cards:number'),
              cell: ({ memberNumber }) => memberNumber ?? t('people:learner'),
            },
            {
              label: t('cards:code'),
              cell: ({ id, code }) => <Link to={`/members/${id}/card`}>{stateOf(code)}</Link>,
            },
          ]}
        />
        <CardPreview person={selected[0] ?? people[0]!} sectionName={sectionName} />
      </div>
    </>
  );
}
