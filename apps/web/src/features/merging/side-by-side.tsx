import type { Family } from '@wbssms/shared/family';
import {
  canKeepBoth,
  detailsIn,
  isContested,
  MergeField,
  type MergeSide,
} from '@wbssms/shared/merging';
import { fullName } from '@wbssms/shared/people';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useDates } from '../../dates.ts';
import type { IsWrong } from '../../form.ts';
import { Table } from '../../ui/table.tsx';
import { useShownDetails } from '../editing/shown-details.ts';
import { useRelationshipName } from '../family/family.ts';
import { Recorded } from '../people/profile/recorded.tsx';
import { useShownPeriod } from './merging.ts';
import styles from './merging.module.css';

type Sides = readonly [MergeSide, MergeSide];

interface Row {
  key: string;
  label: string;
  /** What each record says, as text, so that it can be compared. A line for each part. */
  said: [string[], string[]];
  /** The field to be decided about, if the two do not agree on it. */
  field?: MergeField;
}

interface Props {
  sides: Sides;
  /** Lets the user choose where the two differ. */
  mayChoose: boolean;
  isWrong: IsWrong;
}

/** Everything about two records that the user may see, with the differences marked. */
export function SideBySide({ sides, mayChoose, isWrong }: Props) {
  const { t } = useTranslation();
  const rows = useRows(sides);
  const differs = ({ said: [one, other] }: Row) =>
    one.length > 0 && other.length > 0 && one.join('\n') !== other.join('\n');
  const hasBoth = mayChoose && rows.some(({ field }) => field && canKeepBoth(field));
  const errorId = (field: MergeField) => `wrong-${field}`;

  const radio = (field: MergeField, value: string, name: string, shown: ReactNode) => (
    <label className={styles.option}>
      <input
        type="radio"
        name={`choices.${field}`}
        value={value}
        aria-label={name}
        aria-invalid={isWrong(`choices.${field}`) ? true : undefined}
        aria-describedby={isWrong(`choices.${field}`) ? errorId(field) : undefined}
      />
      <span>{shown}</span>
    </label>
  );
  const cell = (index: 0 | 1) => (row: Row) => {
    const { said, field, label } = row;
    const lines = said[index].map((line) => <div key={line}>{line}</div>);
    if (!mayChoose || !field) return <Recorded>{lines.length > 0 && lines}</Recorded>;
    const value = said[index].join(', ');
    const name = t('merging:choose.keep', { field: label, value });
    return radio(field, sides[index].id, name, lines);
  };

  return (
    <div className={styles.comparison}>
      <Table
        name={t('merging:compare.table')}
        rows={rows}
        rowKey={({ key }) => key}
        stacked
        columns={[
          {
            label: t('merging:compare.detail'),
            cell: (row) => (
              <>
                {row.label}
                {differs(row) && (
                  <span className={styles.differs}>{t('merging:compare.differs')}</span>
                )}
                {row.field && isWrong(`choices.${row.field}`) && (
                  <span id={errorId(row.field)} className={styles.error}>
                    {t('merging:choose.missing')}
                  </span>
                )}
              </>
            ),
          },
          { label: t('merging:compare.record', { number: 1 }), cell: cell(0) },
          { label: t('merging:compare.record', { number: 2 }), cell: cell(1) },
          ...(hasBoth
            ? [
                {
                  label: t('merging:choose.both'),
                  cell: (row: Row) =>
                    row.field &&
                    canKeepBoth(row.field) &&
                    radio(
                      row.field,
                      'both',
                      t('merging:choose.keepBoth', { field: row.label }),
                      t('merging:choose.both'),
                    ),
                },
              ]
            : []),
        ]}
      />
      <p className={styles.profiles}>
        {sides.map(({ id }, index) => (
          <Link key={id} to={`/members/${id}`}>
            {t('merging:compare.profile', { number: index + 1 })}
          </Link>
        ))}
      </p>
    </div>
  );
}

/** The rows of what at least one of the two records says. */
function useRows(sides: Sides): Row[] {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const shownPeriod = useShownPeriod();
  const { label, show } = useShownDetails();
  const relationshipName = useRelationshipName();

  const row = (key: string, name: string, say: (side: MergeSide) => (string | null | false)[]) => {
    const said = sides.map((side) => say(side).filter((line) => !!line)) as Row['said'];
    return { key, label: name, said };
  };
  const day = (date: string | null) => [date && showDate(date)];
  const tied = (tie: Family['dependants'][number]) =>
    t('merging:compare.relative', { name: fullName(tie), relationship: relationshipName(tie) });

  const fieldRow = (field: MergeField): Row => {
    const name = field === 'address' ? t('merging:compare.address') : label(field as 'phones');
    const shown = row(field, name, ({ details }) =>
      detailsIn(field).map((detail) => {
        const value = details && show(detail, details[detail]);
        if (!value || field !== 'address') return value ?? null;
        return t('membership:said', { field: label(detail), value });
      }),
    );
    const [one, other] = sides;
    const isOpen =
      !!one.details && !!other.details && isContested(one.details, other.details, field);
    return isOpen ? { ...shown, field } : shown;
  };

  return [
    row('memberNumber', t('membership:fields.memberNumber'), ({ memberNumber }) => [memberNumber]),
    row('oldPaperId', t('membership:fields.oldPaperId'), ({ oldPaperId }) => [oldPaperId]),
    row('learnerFrom', t('merging:compare.learnerFrom'), (side) => day(side.learnerFrom)),
    row('joinedOn', t('membership:fields.joinedOn'), ({ joinedOn }) => day(joinedOn)),
    ...(['category', 'status', 'section'] as const).map((kind) =>
      row(kind, t(`membership:timeline.kinds.${kind}`), ({ periods }) =>
        periods.filter((period) => period.kind === kind).map(shownPeriod),
      ),
    ),
    ...MergeField.options.map(fieldRow),
    row('relatives', t('family:relatives'), ({ family }) => family?.relatives.map(tied) ?? []),
    row('dependants', t('family:dependants'), ({ family }) => family?.dependants.map(tied) ?? []),
    row('card', t('merging:compare.card'), ({ hasCard }) => [
      t(hasCard ? 'merging:compare.hasCard' : 'merging:compare.noCard'),
    ]),
    row('sessions', t('merging:compare.sessions'), ({ sessions }) => [String(sessions)]),
  ].filter(({ said: [one, other] }) => one.length > 0 || other.length > 0);
}
