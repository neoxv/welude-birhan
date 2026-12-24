import { useMutation, useQuery } from '@tanstack/react-query';
import type { PossibleDuplicate, PossibleDuplicates } from '@wbssms/shared/duplicates';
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
  /** How often saving was refused, also the `key` of this question, which then starts again. */
  asked: number;
  /** Asks about the newcomer's own new guardian, not about people on record. */
  aboutGuardian?: boolean;
  /** While what was decided is being saved. */
  busy: boolean;
  /** Everyone who is alike is somebody else. */
  onNotDuplicate: (ids: string[]) => void;
  /**
   * The new person is this one, and those decided about before are somebody else. For a guardian, who
   * is not on record, there is nobody to open.
   */
  onSamePerson: (person: PossibleDuplicate, notDuplicateOf: string[]) => void;
  onBack: () => void;
}

/** Shows someone new beside everyone on record whom they resemble, until each is decided about. */
export function DuplicateQuestion({
  title,
  newcomer,
  asked,
  aboutGuardian = false,
  busy,
  onNotDuplicate,
  onSamePerson,
  onBack,
}: Props) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  const [others, setOthers] = useState(newcomer.notDuplicateOf);
  const { data, error, isFetching, refetch } = useQuery(duplicatesQuery(newcomer.search, asked));
  const same = useMutation({
    mutationFn: async ({ id }: PossibleDuplicate) => {
      if (!aboutGuardian) await recordSamePerson(id, newcomer.search.as);
    },
    onSuccess: (_, person) => onSamePerson(person, others),
  });
  // The question takes the place of the form.
  useEffect(() => heading.current?.focus(), []);

  const items = data && (aboutGuardian ? guardianIn(newcomer, data) : data.items);
  const decide = (id: string) => {
    const decided = [...others, id];
    setOthers(decided);
    if (items!.every((item) => decided.includes(item.id))) onNotDuplicate(decided);
  };
  /** What becomes of someone on record who is the same person. */
  const hintFor = (item: PossibleDuplicate) => {
    if (aboutGuardian) return 'ownGuardian';
    const { as } = newcomer.search;
    return as === 'learner' && isOnlyRelative(item) ? 'onRecord' : as;
  };
  const isBusy = busy || same.isPending;

  return (
    <section className={styles.question} aria-labelledby="duplicate-question">
      <h2 id="duplicate-question" ref={heading} tabIndex={-1}>
        {title}
      </h2>
      <p>{t(`duplicates:${aboutGuardian ? 'explanationGuardian' : 'explanation'}`)}</p>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {same.error && <Failure error={same.error} />}
      <p role="status">{(isFetching || busy) && t('app:loading')}</p>
      {!isBusy && items?.every(({ id }) => others.includes(id)) && (
        <>
          <p>{t('duplicates:nobodyLeft')}</p>
          <Button look="main" busy={isBusy} onClick={() => onNotDuplicate(others)}>
            {t('duplicates:again')}
          </Button>
        </>
      )}
      {items?.map((item) =>
        others.includes(item.id) ? (
          <p key={item.id}>{t('duplicates:decidedNot', { name: fullName(item) })}</p>
        ) : (
          <article key={item.id} className={styles.match} aria-label={fullName(item)}>
            <Comparison
              newcomer={newcomer}
              onRecord={item}
              label={t(`duplicates:${aboutGuardian ? 'newGuardian' : 'onRecord'}`)}
            />
            <div>
              <h3>{t('duplicates:why')}</h3>
              <ul>
                {item.reasons.map((reason) => (
                  <li key={reason}>{t(`duplicates:reasons.${reason}`)}</li>
                ))}
              </ul>
            </div>
            <p>{t(`duplicates:samePersonHint.${hintFor(item)}`)}</p>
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

/** The new guardian as someone to compare with, if they are alike. */
function guardianIn({ search, guardian }: Newcomer, found: PossibleDuplicates) {
  const { guardianReasons: reasons } = found;
  if (!guardian || reasons.length === 0) return [];
  const { givenName, fatherName, grandfatherName } = guardian;
  const names = { givenName, fatherName, grandfatherName };
  return [{ id: 'guardian', ...names, phones: search.guardianPhones, reasons }];
}

interface ComparisonProps {
  newcomer: Newcomer;
  onRecord: PossibleDuplicate;
  /** What the other person is. */
  label: string;
}

function Comparison({ newcomer, onRecord, label }: ComparisonProps) {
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
      // Unknown of a relative from another Section.
      onRecord.category
        ? `${t(`membership:categories.${onRecord.category}`)}, ${onRecord.memberNumber}`
        : onRecord.isLearner !== undefined &&
          t(
            onRecord.isLearner
              ? 'people:learner'
              : onRecord.isFormerLearner
                ? 'people:formerLearner'
                : 'duplicates:relativeOnly',
          ),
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
        { label, cell: ([, , isOnRecord]) => shown(isOnRecord) },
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
