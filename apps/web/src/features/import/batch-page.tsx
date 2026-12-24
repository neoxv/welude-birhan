import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import {
  ImportRowsQuery,
  type ImportRow,
  type ImportRowState,
  MOST_EXAMPLES,
  type OpenedImportBatch,
} from '@wbssms/shared/import';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router';
import { saveFile } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { Button } from '../../ui/button.tsx';
import { Facts } from '../../ui/facts.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Page } from '../../ui/page.tsx';
import { Table } from '../../ui/table.tsx';
import { useAccess } from '../identity/session.ts';
import { CommitBar } from './commit-bar.tsx';
import { Findings } from './findings.tsx';
import { batchQuery, rowsQuery, useColumnNames } from './import.ts';
import styles from './import.module.css';
import { RowDecision } from './row-decision.tsx';

/** What the check of a file found, row by row, and what an officer makes of it. */
export function BatchPage() {
  const { t } = useTranslation();
  const id = useParams().id!;
  const { data: batch, error, refetch } = useQuery(batchQuery(id));
  const [parameters] = useSearchParams();
  const mayCommit = useAccess().may('import.commit');
  // Here, so that the choice outlasts the pages of the list and the look at one row.
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const row = Number(parameters.get('row'));
  const download = useMutation({ mutationFn: () => saveFile('GET', `/import/batches/${id}/file`) });
  return (
    <Page
      title={batch?.fileName ?? t('import:batch.title')}
      actions={
        batch && (
          <Button busy={download.isPending} onClick={() => download.mutate()}>
            {t('import:batch.download')}
          </Button>
        )
      }
    >
      <p>
        <Link to="/members/import">{t('import:batch.back')}</Link>
      </p>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {download.error && <Failure error={download.error} />}
      {!batch && !error && <p>{t('app:loading')}</p>}
      {batch && row > 0 && mayCommit && <RowDecision key={row} batchId={id} number={row} />}
      {batch && !(row > 0 && mayCommit) && (
        <>
          <Summary batch={batch} />
          <Rows batch={batch} chosen={chosen} onChoose={mayCommit ? setChosen : undefined} />
          {mayCommit && <CommitBar batch={batch} chosen={chosen} onChoose={setChosen} />}
        </>
      )}
    </Page>
  );
}

function Summary({ batch }: { batch: OpenedImportBatch }) {
  const { t } = useTranslation();
  const { showMoment } = useDates();
  const nameOf = useColumnNames();
  const { uploadedAt, uploadedBy, counts, commits, exampleRows, absentColumns } = batch;
  return (
    <div className={styles.summary}>
      <Facts
        facts={[
          [t('import:batches.uploaded'), showMoment(uploadedAt)],
          [t('import:batches.uploadedBy'), uploadedBy],
        ]}
      />
      {commits.length === 0 && <p>{t('import:batch.unchanged')}</p>}
      {counts.error > 0 && <p>{t('import:batch.correct')}</p>}
      {exampleRows.length > 0 && (
        <p>
          {exampleRows.length < MOST_EXAMPLES
            ? t('import:batch.examples', {
                count: exampleRows.length,
                rows: exampleRows.join(', '),
              })
            : t('import:batch.manyExamples', { rows: exampleRows.join(', ') })}
        </p>
      )}
      {absentColumns.length > 0 && (
        <p>{t('import:batch.absent', { columns: absentColumns.map(nameOf).join(', ') })}</p>
      )}
      {commits.length > 0 && (
        <section className={styles.list} aria-labelledby="import-commits">
          <h2 id="import-commits">{t('import:commits.title')}</h2>
          <Table
            name={t('import:commits.title')}
            rows={commits}
            rowKey={(commit) => commit.id}
            columns={[
              {
                label: t('import:commits.when'),
                cell: ({ committedAt }) => showMoment(committedAt),
              },
              { label: t('import:commits.by'), cell: ({ committedBy }) => committedBy },
              { label: t('import:commits.rows'), cell: ({ rows }) => rows },
              { label: t('import:commits.registered'), cell: ({ registered }) => registered },
              { label: t('import:commits.onRecord'), cell: ({ onRecord }) => onRecord },
              { label: t('import:commits.guardians'), cell: ({ guardians }) => guardians },
            ]}
          />
        </section>
      )}
    </div>
  );
}

interface RowsProps {
  batch: OpenedImportBatch;
  /** The numbers of the rows that shall enter the register. */
  chosen: ReadonlySet<number>;
  /** Undefined for whoever may only look. */
  onChoose: ((chosen: ReadonlySet<number>) => void) | undefined;
}

/** The address holds the kind of rows and the page, so that going back works. */
function Rows({ batch: { id, counts }, chosen: chosenRows, onChoose }: RowsProps) {
  const { t } = useTranslation();
  const [parameters] = useSearchParams();
  const chosen = ImportRowsQuery.safeParse(Object.fromEntries(parameters)).data ?? { page: 1 };
  const { data, error, refetch } = useQuery({
    ...rowsQuery(id, chosen),
    placeholderData: keepPreviousData,
  });
  const pages = data ? Math.ceil(data.total / data.pageSize) : 0;
  const addressOf = (state: ImportRowState | undefined, page = 1) => {
    const search = new URLSearchParams({
      ...(state && { state }),
      ...(page > 1 && { page: String(page) }),
    });
    return `?${search}`;
  };
  const choices = [
    [undefined, t('import:rows.all'), counts.rows],
    ['error', t('import:states.error'), counts.error],
    ['duplicate', t('import:states.duplicate'), counts.duplicate],
    ['ready', t('import:states.ready'), counts.ready],
    ['left_out', t('import:states.left_out'), counts.leftOut],
    ['committed', t('import:states.committed'), counts.committed],
  ] as const;

  return (
    <section className={styles.list} aria-labelledby="import-rows">
      <h2 id="import-rows">{t('import:rows.title')}</h2>
      <nav aria-label={t('import:rows.show')} className={styles.choices}>
        {choices.map(([state, label, count]) => (
          <Link
            key={label}
            to={addressOf(state)}
            aria-current={state === chosen.state || undefined}
          >
            <strong>{count}</strong> {label}
          </Link>
        ))}
      </nav>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      <p role="status">
        {!data && !error && t('app:loading')}
        {data?.total === 0 && t('import:rows.empty')}
      </p>
      {data && data.total > 0 && (
        <Table
          name={t('import:rows.title')}
          rows={data.items}
          rowKey={(row) => row.id}
          columns={[
            { label: t('import:rows.number'), cell: ({ number }) => number },
            {
              label: t('import:rows.name'),
              cell: ({ name, committed }) =>
                committed ? (
                  <Link to={`/members/${committed.personId}`}>{name}</Link>
                ) : (
                  name || t('import:rows.nameless')
                ),
            },
            {
              label: t('import:rows.state'),
              cell: ({ state }) => (
                <span className={styles[state]}>{t(`import:rowStates.${state}`)}</span>
              ),
            },
            ...(onChoose
              ? [
                  {
                    label: t('import:commits.choose'),
                    cell: (row: ImportRow) => (
                      <RowActions row={row} chosen={chosenRows} onChoose={onChoose} />
                    ),
                  },
                ]
              : []),
            { label: t('import:rows.findings'), cell: (row) => <Findings row={row} /> },
          ]}
        />
      )}
      {pages > 1 && (
        <nav aria-label={t('import:rows.pages')} className={styles.pages}>
          {Array.from({ length: pages }, (_, index) => index + 1).map((page) => (
            <Link
              key={page}
              to={addressOf(chosen.state, page)}
              aria-current={page === chosen.page ? 'page' : undefined}
            >
              {page}
            </Link>
          ))}
        </nav>
      )}
    </section>
  );
}

/** To choose a row that is ready, or to decide about one that somebody has to look at. */
function RowActions({ row, chosen, onChoose }: Omit<RowsProps, 'batch'> & { row: ImportRow }) {
  const { t } = useTranslation();
  const [parameters] = useSearchParams();
  const { number, state, isSentBack } = row;
  const mayDecide = isSentBack || (state !== 'error' && state !== 'committed');
  const address = new URLSearchParams(parameters);
  address.set('row', String(number));
  return (
    <div className={styles.actions}>
      {state === 'ready' && (
        <label className={styles.choose}>
          <input
            type="checkbox"
            aria-label={t('import:commits.chooseRow', { number })}
            checked={chosen.has(number)}
            onChange={({ target }) => {
              const next = new Set(chosen);
              if (target.checked) next.add(number);
              else next.delete(number);
              onChoose!(next);
            }}
          />
        </label>
      )}
      {mayDecide && (
        <Link to={`?${address}`} aria-label={t('import:decision.openRow', { number })}>
          {t('import:decision.open')}
        </Link>
      )}
    </div>
  );
}
