import type { Counts, MemberSummary } from '@wbssms/shared/reports';
import { useTranslation } from 'react-i18next';
import { Table } from '../../ui/table.tsx';
import { useSectionNames } from '../people/people.ts';
import styles from './reports.module.css';

/** The name of a Section comes later than the numbers, so a row is known by its id. */
type Row = Counts & { id: string; label: string };
const sum = ({ members, terminated, learners }: Counts) => members + terminated + learners;

/** The same people counted in four ways. */
export function SummaryTables({ summary }: { summary: MemberSummary }) {
  const { t } = useTranslation();
  const sectionName = useSectionNames();
  const learner = t('people:learner');
  const { total, byCategory, byStatus, bySection, byGender } = summary;

  const tables: [name: string, rows: Row[]][] = [
    [
      t('membership:fields.category'),
      byCategory.map(({ category, ...counts }) => ({
        ...counts,
        id: category ?? 'none',
        label: category ? t(`membership:categories.${category}`) : learner,
      })),
    ],
    [
      t('membership:fields.status'),
      byStatus.map(({ status, ...counts }) => ({
        ...counts,
        id: status ?? 'none',
        label: status ? t(`membership:statuses.${status}`) : learner,
      })),
    ],
    [
      t('people:fields.sectionId'),
      bySection.map(({ sectionId, ...counts }) => ({
        ...counts,
        id: sectionId ?? 'none',
        label: sectionId ? sectionName(sectionId) : t('reports:summary.noSection'),
      })),
    ],
    [
      t('people:fields.gender'),
      byGender.map(({ gender, ...counts }) => ({
        ...counts,
        id: gender ?? 'none',
        label: gender ? t(`people:genders.${gender}`) : t('reports:summary.genderHidden'),
      })),
    ],
  ];

  return (
    <>
      <div className={styles.summary}>
        {tables.map(([name, rows]) => (
          <Table
            key={name}
            name={t('reports:summary.by', { name })}
            rows={[...rows, { ...total, id: 'total', label: t('reports:summary.total') }]}
            rowKey={({ id }) => id}
            columns={[
              { label: name, cell: ({ label }) => label },
              { label: t('reports:summary.members'), cell: ({ members }) => members },
              { label: t('reports:summary.terminated'), cell: ({ terminated }) => terminated },
              { label: t('reports:summary.learners'), cell: ({ learners }) => learners },
              { label: t('reports:summary.total'), cell: sum },
            ]}
          />
        ))}
      </div>
      <p>{t('reports:summary.explanation')}</p>
      {bySection.some(({ sectionId }) => !sectionId) && (
        <p>{t('reports:summary.noSectionMeans')}</p>
      )}
    </>
  );
}
