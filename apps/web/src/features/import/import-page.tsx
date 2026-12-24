import { useMutation, useQuery } from '@tanstack/react-query';
import { HeadingProblem, ImportColumn, MAX_IMPORT_ROWS } from '@wbssms/shared/import';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { ApiFailure, saveFile } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Page } from '../../ui/page.tsx';
import { Table } from '../../ui/table.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { Warning } from '../../ui/warning.tsx';
import { useAccess } from '../identity/session.ts';
import { batchesQuery, useColumnNames, useFileCheck } from './import.ts';
import styles from './import.module.css';

/** The template, a file to check, and the files that were checked before. */
export function ImportPage() {
  const { t } = useTranslation();
  const access = useAccess();
  const { data } = useQuery(batchesQuery);
  return (
    <Page title={t('import:title')}>
      <p>{t('import:explanation')}</p>
      <div className={styles.steps}>
        <Template />
        <Upload />
      </div>
      {/* Below the steps, because it comes later and would push them away. */}
      {data && !data.isLinked && access.may('import.commit') && (
        <Warning>
          <p>{t('import:notLinked')}</p>
        </Warning>
      )}
      <Batches />
    </Page>
  );
}

function Template() {
  const { t } = useTranslation();
  const download = useMutation({ mutationFn: () => saveFile('GET', '/import/template') });
  return (
    <section className={styles.step} aria-labelledby="import-template">
      <h2 id="import-template">{t('import:template.title')}</h2>
      <p>{t('import:template.text')}</p>
      <ul>
        {(['one', 'dates', 'text', 'example', 'order'] as const).map((rule) => (
          <li key={rule}>{t(`import:rules.${rule}`)}</li>
        ))}
      </ul>
      {download.error && <Failure error={download.error} />}
      <div>
        <Button busy={download.isPending} onClick={() => download.mutate()}>
          {t('import:template.download')}
        </Button>
      </div>
    </section>
  );
}

function Upload() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const check = useFileCheck();
  const [file, setFile] = useState<File>();
  const [isMissing, setIsMissing] = useState(false);
  return (
    <section className={styles.step} aria-labelledby="import-upload">
      <h2 id="import-upload">{t('import:upload.title')}</h2>
      <form
        className={styles.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (check.isPending) return;
          setIsMissing(!file);
          if (!file) return;
          check.mutate(file, { onSuccess: ({ id }) => void navigate(`/members/import/${id}`) });
        }}
      >
        <TextField
          type="file"
          name="file"
          accept=".xlsx"
          label={t('import:upload.file')}
          hint={t('import:upload.hint', { rows: MAX_IMPORT_ROWS.toLocaleString('en') })}
          error={isMissing ? t('import:upload.missing') : undefined}
          onChange={({ target }) => {
            setFile(target.files?.[0]);
            setIsMissing(false);
            check.reset();
          }}
          // A file that was corrected has the same name. Without this, choosing it again does nothing.
          onClick={({ currentTarget }) => {
            currentTarget.value = '';
            setFile(undefined);
          }}
        />
        {check.error && <Failure error={check.error} />}
        <WrongHeadings error={check.error} />
        <div>
          <Button type="submit" look="main" busy={check.isPending}>
            {t('import:upload.submit')}
          </Button>
        </div>
        <p role="status">{check.isPending && t('import:upload.checking')}</p>
      </form>
    </section>
  );
}

/** Which headings are not those of the template, by the letters of their columns. */
function WrongHeadings({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const nameOf = useColumnNames();
  if (!(error instanceof ApiFailure) || error.code !== 'import.headings_wrong') return null;
  return (
    <ul>
      {error.fields.map(({ path, message }) => {
        const problem = HeadingProblem.parse(message);
        const column = ImportColumn.safeParse(path);
        return (
          <li key={path}>
            {t(`import:upload.heading.${problem}`, {
              column: column.success ? nameOf(column.data) : path,
            })}
          </li>
        );
      })}
    </ul>
  );
}

function Batches() {
  const { t } = useTranslation();
  const { showMoment } = useDates();
  const { data, error, refetch } = useQuery(batchesQuery);
  return (
    <section className={styles.list} aria-labelledby="import-batches">
      <h2 id="import-batches">{t('import:batches.title')}</h2>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!data && !error && <p>{t('app:loading')}</p>}
      {data?.items.length === 0 && <p>{t('import:batches.empty')}</p>}
      {data && data.items.length > 0 && (
        <Table
          name={t('import:batches.title')}
          rows={data.items}
          rowKey={({ id }) => id}
          columns={[
            {
              label: t('import:batches.file'),
              cell: ({ id, fileName }) => <Link to={`/members/import/${id}`}>{fileName}</Link>,
            },
            {
              label: t('import:batches.uploaded'),
              cell: ({ uploadedAt }) => showMoment(uploadedAt),
            },
            { label: t('import:batches.uploadedBy'), cell: ({ uploadedBy }) => uploadedBy },
            { label: t('import:rows.title'), cell: ({ counts }) => counts.rows },
            { label: t('import:states.ready'), cell: ({ counts }) => counts.ready },
            { label: t('import:states.error'), cell: ({ counts }) => counts.error },
            { label: t('import:states.duplicate'), cell: ({ counts }) => counts.duplicate },
            { label: t('import:states.committed'), cell: ({ counts }) => counts.committed },
            {
              label: t('import:batches.committedBy'),
              cell: ({ commits }) =>
                [...new Set(commits.map(({ committedBy }) => committedBy))].join(', '),
            },
          ]}
        />
      )}
    </section>
  );
}
