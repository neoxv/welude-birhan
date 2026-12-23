import { useMutation, useQuery } from '@tanstack/react-query';
import type { PossibleDuplicate } from '@wbssms/shared/duplicates';
import { fullName } from '@wbssms/shared/people';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDates } from '../../dates.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Table } from '../../ui/table.tsx';
import { useAccess } from '../identity/session.ts';
import { useSectionNames } from '../people/people.ts';
import styles from './duplicates.module.css';
import { duplicatesQuery, isOnlyRelative, type Newcomer, recordSamePerson } from './duplicates.ts';

interface Props {
  title: string;
  newcomer: Newcomer;
  /** While what was decided is being saved. */
  busy: boolean;
  /** Everyone who is alike is somebody else. */
  onNotDuplicate: (ids: string[]) => void;
  /** The new person is this one, and those decided about before are somebody else. */
  onSamePerson: (person: PossibleDuplicate, notDuplicateOf: string[]) => void;
  onBack: () => void;
}

/** Shows someone new beside everyone on record whom they resemble, until each is decided about. */
export function DuplicateQuestion({
  title,
  newcomer,
  busy,
  onNotDuplicate,
  onSamePerson,
  onBack,
}: Props) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  const [others, setOthers] = useState<string[]>([]);
  const { data, error, isFetching, refetch } = useQuery(duplicatesQuery(newcomer.search));
  const same = useMutation({
    mutationFn: ({ id }: PossibleDuplicate) => recordSamePerson(id, newcomer.search.as),
    onSuccess: (_, person) => onSamePerson(person, others),
  });
  // The question takes the place of the form.
  useEffect(() => heading.current?.focus(), []);

  const decide = (id: string) => {
    const decided = [...others, id];
    setOthers(decided);
    if (data!.items.every((item) => decided.includes(item.id))) onNotDuplicate(decided);
  };
  /** What becomes of someone on record who is the same person. */
  const use = (item: PossibleDuplicate) =>
    newcomer.search.as === 'learner' && isOnlyRelative(item) ? 'onRecord' : newcomer.search.as;
  const isBusy = busy || same.isPending;

  return (
    <section className={styles.question} aria-labelledby="duplicate-question">
      <h2 id="duplicate-question" ref={heading} tabIndex={-1}>
        {title}
      </h2>
      <p>{t('duplicates:explanation')}</p>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {same.error && <Failure error={same.error} />}
      <p role="status">{(isFetching || busy) && t('app:loading')}</p>
      {data?.items.length === 0 && !busy && (
        <>
          <p>{t('duplicates:nobodyLeft')}</p>
          <Button look="main" busy={isBusy} onClick={() => onNotDuplicate([])}>
            {t('duplicates:again')}
          </Button>
        </>
      )}
      {data?.items.map((item) =>
        others.includes(item.id) ? (
          <p key={item.id}>{t('duplicates:decidedNot', { name: fullName(item) })}</p>
        ) : (
          <article key={item.id} className={styles.match} aria-label={fullName(item)}>
            <Comparison newcomer={newcomer} onRecord={item} />
            <div>
              <h3>{t('duplicates:why')}</h3>
              <ul>
                {item.reasons.map((reason) => (
                  <li key={reason}>{t(`duplicates:reasons.${reason}`)}</li>
                ))}
              </ul>
            </div>
            <p>{t(`duplicates:samePersonHint.${use(item)}`)}</p>
            <div className={styles.answers}>
              <Button
                busy={isBusy}
                aria-label={t('duplicates:samePersonName', { name: fullName(item) })}
                onClick={() => same.mutate(item)}
              >
                {t('duplicates:samePerson')}
              </Button>
              <Button
                busy={isBusy}
                aria-label={t('duplicates:notDuplicateName', { name: fullName(item) })}
                onClick={() => decide(item.id)}
              >
                {t('duplicates:notDuplicate')}
              </Button>
            </div>
          </article>
        ),
      )}
      <Button busy={isBusy} onClick={onBack}>
        {t('duplicates:back')}
      </Button>
    </section>
  );
}

function Comparison({ newcomer, onRecord }: { newcomer: Newcomer; onRecord: PossibleDuplicate }) {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const sectionName = useSectionNames();
  const { search, gender, sectionId, guardian } = newcomer;
  const list = (phones: string[] | undefined) =>
    phones?.map((phone) => <div key={phone}>{phone}</div>);

  type Row = [label: string, isNew: ReactNode, isOnRecord: ReactNode];
  const rows: Row[] = [
    ...(['givenName', 'fatherName', 'grandfatherName'] as const).map((field): Row => [
      t(`people:fields.${field}`),
      search[field],
      onRecord[field],
    ]),
    [
      t('duplicates:standing'),
      null,
      onRecord.category
        ? `${t(`membership:categories.${onRecord.category}`)}, ${onRecord.memberNumber}`
        : t(onRecord.isLearner ? 'people:learner' : 'duplicates:relativeOnly'),
    ],
    [
      t('people:fields.sectionId'),
      sectionId && sectionName(sectionId),
      onRecord.sectionId && sectionName(onRecord.sectionId),
    ],
    [
      t('people:fields.gender'),
      gender && t(`people:genders.${gender}`),
      onRecord.gender && t(`people:genders.${onRecord.gender}`),
    ],
    [
      t('people:fields.birthDate'),
      search.birthDate && showDate(search.birthDate),
      onRecord.birthDate && showDate(onRecord.birthDate),
    ],
    [t('people:fields.phones'), list(search.phones), list(onRecord.phones)],
    [
      t('duplicates:guardian'),
      guardian ? fullName(guardian) : search.guardianId && t('family:relative.existing'),
      onRecord.guardian && fullName(onRecord.guardian),
    ],
    [t('duplicates:guardianPhones'), list(search.guardianPhones), list(onRecord.guardian?.phones)],
  ];
  const isKnown = (value: ReactNode) => (Array.isArray(value) ? value.length > 0 : !!value);
  const shown = (value: ReactNode) => (isKnown(value) ? value : t('people:form.unknown'));
  return (
    <Table
      name={t('duplicates:compare', { name: fullName(onRecord) })}
      rows={rows.filter(([, isNew, isOnRecord]) => isKnown(isNew) || isKnown(isOnRecord))}
      rowKey={([label]) => label}
      columns={[
        { label: t('duplicates:detail'), cell: ([label]) => label },
        {
          label: t('duplicates:new'),
          // What someone is on record as has no counterpart in someone new.
          cell: ([label, isNew]) => (label === t('duplicates:standing') ? '' : shown(isNew)),
        },
        { label: t('duplicates:onRecord'), cell: ([, , isOnRecord]) => shown(isOnRecord) },
      ]}
    />
  );
}

/** Tells an officer of some Sections that others on record may be alike without their knowing. */
export function OnlyOwnSections() {
  const { t } = useTranslation();
  const isLimited = useAccess().sections('personal_details.view') !== 'all';
  return isLimited && <p>{t('duplicates:onlySections')}</p>;
}
