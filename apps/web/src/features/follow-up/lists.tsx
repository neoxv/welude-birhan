import type { Permission } from '@wbssms/shared/access';
import { fullName, type PersonSummary } from '@wbssms/shared/people';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { command } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Table } from '../../ui/table.tsx';
import { useAccess } from '../identity/session.ts';
import { peopleKey, useSectionNames } from '../people/people.ts';
import { StatusBadge } from '../people/status-badge.tsx';
import type { ListPath, ListRow } from './follow-up.ts';

interface CellProps<P extends ListPath> {
  row: ListRow<P>;
  /** Tells what has been done about someone, who may no longer be on the list after it. */
  onDone: (message: string) => void;
}

interface Column<P extends ListPath> {
  label: string;
  Cell: (props: CellProps<P>) => ReactNode;
  /** Shown on the home page too, beside the name. */
  main?: true;
}

export interface FollowUpList<P extends ListPath = ListPath> {
  path: P;
  /** The permission of the role that acts on it. */
  needs: Permission;
  title: string;
  /** Who is on it and what to do about them. */
  explanation: string;
  columns: Column<P>[];
}

/** Joins lists whose rows differ. Each is only ever given the rows of its own path. */
const list = <P extends ListPath>(definition: FollowUpList<P>) =>
  definition as unknown as FollowUpList;

const section: Column<ListPath> = {
  label: 'people:fields.sectionId',
  Cell: ({ row }) => <SectionName id={row.sectionId} />,
};
const status: Column<ListPath> = {
  label: 'membership:fields.status',
  Cell: ({ row: { status } }) => <StatusName status={status} />,
};

/** Every list, in the order of the tabs. */
export const followUpLists: readonly FollowUpList[] = [
  list<'turned-18'>({
    path: 'turned-18',
    needs: 'follow_up.turned_18',
    title: 'followUp:turned18.title',
    explanation: 'followUp:turned18.explanation',
    columns: [{ label: 'followUp:turned18.since', Cell: Turned18, main: true }, section, status],
  }),
  list<'birth-dates'>({
    path: 'birth-dates',
    needs: 'follow_up.turned_18',
    title: 'followUp:birthDates.title',
    explanation: 'followUp:birthDates.explanation',
    columns: [
      { label: 'followUp:birthDates.known', Cell: Certainty, main: true },
      { label: 'followUp:birthDates.action', Cell: Review },
      section,
      status,
    ],
  }),
  list<'probations'>({
    path: 'probations',
    needs: 'follow_up.probations',
    title: 'followUp:probations.title',
    explanation: 'followUp:probations.explanation',
    columns: [
      { label: 'membership:fields.probationEndsOn', Cell: ProbationEnd, main: true },
      { label: 'followUp:probations.next', Cell: AfterProbation },
      section,
    ],
  }),
  list<'ages'>({
    path: 'ages',
    needs: 'follow_up.ages',
    title: 'followUp:ages.title',
    explanation: 'followUp:ages.explanation',
    columns: [
      { label: 'membership:fields.category', Cell: CategoryName, main: true },
      section,
      status,
    ],
  }),
  list<'guardians'>({
    path: 'guardians',
    needs: 'follow_up.guardians',
    title: 'followUp:guardians.title',
    explanation: 'followUp:guardians.explanation',
    columns: [{ ...section, main: true }, status],
  }),
  list<'sections'>({
    path: 'sections',
    needs: 'follow_up.sections',
    title: 'followUp:sections.title',
    explanation: 'followUp:sections.explanation',
    columns: [
      { label: 'followUp:sections.now', Cell: section.Cell },
      { label: 'followUp:sections.fitting', Cell: FittingSection, main: true },
    ],
  }),
  list<'old-dates'>({
    path: 'old-dates',
    needs: 'follow_up.old_dates',
    title: 'followUp:oldDates.title',
    explanation: 'followUp:oldDates.explanation',
    columns: [
      { label: 'followUp:oldDates.dates', Cell: DatesOnRecord, main: true },
      { label: 'followUp:oldDates.recorded', Cell: RecordedOn },
      { label: 'followUp:oldDates.action', Cell: CheckDates },
      section,
    ],
  }),
];

/** The lists that the user may read, at least for some Sections. */
export function useFollowUpLists(): readonly FollowUpList[] {
  const access = useAccess();
  return followUpLists.filter(({ needs }) => access.mayAnywhere(needs));
}

interface TableProps {
  list: FollowUpList;
  rows: readonly ListRow<ListPath>[];
  /** Without it, only the main facts are shown, and nothing can be done. */
  onDone?: (message: string) => void;
}

/** Each row leads to the person. */
export function FollowUpTable({ list: { title, columns }, rows, onDone }: TableProps) {
  const { t } = useTranslation();
  if (rows.length === 0) return null;
  return (
    <Table
      stacked
      name={t(title)}
      rows={rows}
      rowKey={({ id }) => id}
      columns={[
        {
          label: t('people:fields.name'),
          cell: (person) => <Link to={`/members/${person.id}`}>{fullName(person)}</Link>,
        },
        ...(onDone
          ? [
              {
                label: t('membership:fields.memberNumber'),
                cell: ({ memberNumber }: PersonSummary) => memberNumber ?? t('people:learner'),
              },
            ]
          : []),
        ...columns
          .filter(({ main }) => main ?? onDone)
          .map(({ label, Cell }) => ({
            label: t(label),
            cell: (row: ListRow<ListPath>) => <Cell row={row} onDone={onDone ?? (() => {})} />,
          })),
      ]}
    />
  );
}

function SectionName({ id }: { id: string | null }) {
  const { t } = useTranslation();
  const sectionName = useSectionNames();
  return id ? sectionName(id) : t('people:section.none');
}

function StatusName({ status }: { status: PersonSummary['status'] }) {
  return status && <StatusBadge status={status} />;
}

function CategoryName({ row: { category } }: { row: ListRow<'ages'> }) {
  const { t } = useTranslation();
  return category && t(`membership:categories.${category}`);
}

function Turned18({ row }: { row: ListRow<'turned-18'> }) {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const date = row.turned18On && showDate(row.turned18On);
  return row.isApproximate ? t('followUp:turned18.atTheLatest', { date }) : date;
}

function Certainty({ row }: { row: ListRow<'birth-dates'> }) {
  const { t } = useTranslation();
  return t(row.isCertainly18 ? 'followUp:birthDates.certain' : 'followUp:birthDates.open');
}

/** What the officer can do about an approximate birth date. */
function Review({ row, onDone }: CellProps<'birth-dates'>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const confirm = useMutation({
    mutationFn: () => command('POST', `/people/${row.id}/coming-of-age`),
    onSuccess: () => {
      onDone(t('followUp:birthDates.done', { name: fullName(row) }));
      return queryClient.invalidateQueries({ queryKey: peopleKey });
    },
  });
  if (!row.isCertainly18) return t('followUp:birthDates.correct');
  return (
    <>
      <Button
        busy={confirm.isPending}
        aria-label={t('followUp:birthDates.confirmPerson', { name: fullName(row) })}
        onClick={() => confirm.mutate()}
      >
        {t('followUp:birthDates.confirm')}
      </Button>
      {confirm.error && <Failure error={confirm.error} />}
    </>
  );
}

function ProbationEnd({ row }: { row: ListRow<'probations'> }) {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const date = showDate(row.probationEndsOn);
  return row.isOverdue ? <strong>{t('followUp:probations.overdue', { date })}</strong> : date;
}

function AfterProbation({ row }: { row: ListRow<'probations'> }) {
  const { t } = useTranslation();
  return t(`followUp:probations.after.${row.next}`);
}

function FittingSection({ row }: { row: ListRow<'sections'> }) {
  const { t } = useTranslation();
  const sectionName = useSectionNames();
  return row.fittingSectionId ? sectionName(row.fittingSectionId) : t('followUp:sections.nothing');
}

function DatesOnRecord({ row }: { row: ListRow<'old-dates'> }) {
  const { t } = useTranslation();
  const { showDate } = useDates();
  return row.forms.map(({ id, type, filedOn }) => (
    <div key={id}>
      {t('followUp:oldDates.date', {
        form: t(`membership:forms.${type}`),
        date: showDate(filedOn),
      })}
    </div>
  ));
}

function RecordedOn({ row }: { row: ListRow<'old-dates'> }) {
  const { showDate } = useDates();
  const days = new Set(row.forms.map(({ recordedOn }) => recordedOn));
  return [...days].map((day) => <div key={day}>{showDate(day)}</div>);
}

/** An HR Head says that a date is that on the paper. A wrong one is corrected in the profile. */
function CheckDates({ row, onDone }: CellProps<'old-dates'>) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const confirm = useMutation({
    mutationFn: ({ id }: { id: string; form: string }) =>
      command('POST', `/follow-up/old-dates/${id}/check`),
    onSuccess: (_, { form }) => {
      onDone(t('followUp:oldDates.done', { form, name: fullName(row) }));
      return queryClient.invalidateQueries({ queryKey: peopleKey });
    },
  });
  if (row.blockedBy) return t(`followUp:oldDates.blocked.${row.blockedBy}`);
  return (
    <>
      {row.forms.map(({ id, type }) => {
        const form = t(`membership:forms.${type}`);
        return (
          <Button
            key={id}
            busy={confirm.isPending && confirm.variables.id === id}
            aria-label={t('followUp:oldDates.confirmPerson', { form, name: fullName(row) })}
            onClick={() => confirm.mutate({ id, form })}
          >
            {t('followUp:oldDates.confirm', { form })}
          </Button>
        );
      })}
      {confirm.error && <Failure error={confirm.error} />}
    </>
  );
}
