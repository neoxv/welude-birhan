import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import {
  type ImportBatch,
  ImportRowsQuery,
  type ImportRowState,
  MOST_EXAMPLES,
} from '@wbssms/shared/import';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router';
import { saveFile } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { Button } from '../../ui/button.tsx';
import { Facts } from '../../ui/facts.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Page } from '../../ui/page.tsx';
import { Table } from '../../ui/table.tsx';
import { Findings } from './findings.tsx';
import { batchQuery, rowsQuery, useColumnNames } from './import.ts';
import styles from './import.module.css';

/** What the check of a file found, row by row. */
export function BatchPage() {
  const { t } = useTranslation();
  const id = useParams().id!;
  const { data: batch, error, refetch } = useQuery(batchQuery(id));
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
      {batch && (
        <>
          <Summary batch={batch} />
          <Rows batch={batch} />
        </>
      )}
    </Page>
  );
}

function Summary({ batch }: { batch: ImportBatch }) {
  const { t } = useTranslation();
  const { showMoment } = useDates();
  const nameOf = useColumnNames();
  const { uploadedAt, uploadedBy, counts, exampleRows, absentColumns } = batch;
  return (
    <div className={styles.summary}>
      <Facts
        facts={[
          [t('import:batches.uploaded'), showMoment(uploadedAt)],
          [t('import:batches.uploadedBy'), uploadedBy],
        ]}
      />
      <p>{t(`import:batch.${counts.error > 0 ? 'unchanged' : 'unchangedGood'}`)}</p>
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
    </div>
  );
}

/** The address holds the choice and the page, so that going back works. */
function Rows({ batch: { id, counts } }: { batch: ImportBatch }) {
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
              cell: ({ name }) => name || t('import:rows.nameless'),
            },
            {
              label: t('import:rows.state'),
              cell: ({ state }) => (
                <span className={styles[state]}>{t(`import:rowStates.${state}`)}</span>
              ),
            },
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
