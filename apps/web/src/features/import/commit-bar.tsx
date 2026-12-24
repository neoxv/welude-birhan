import type { ImportCommitted, OpenedImportBatch } from '@wbssms/shared/import';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiFailure } from '../../api.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { useCommit } from './import.ts';
import styles from './import.module.css';

interface Props {
  batch: OpenedImportBatch;
  chosen: ReadonlySet<number>;
  onChoose: (chosen: ReadonlySet<number>) => void;
}

/**
 * Stays at the bottom of the screen with the number of rows that were chosen. They enter the register
 * after a second look, because that cannot be undone.
 */
export function CommitBar({ batch: { id, readyRows }, chosen, onChoose }: Props) {
  const { t } = useTranslation();
  const [isSure, setIsSure] = useState(false);
  const question = useRef<HTMLParagraphElement>(null);
  const commit = useCommit(id);
  // A row that was chosen may have been committed or sent back since.
  const rows = readyRows.filter((number) => chosen.has(number));
  const count = rows.length;
  const isLost = commit.error instanceof ApiFailure && commit.error.code === 'app.unreachable';
  useEffect(() => {
    if (isSure) question.current?.focus();
  }, [isSure]);

  // With nothing left to commit, it still says what became of the last rows.
  if (readyRows.length === 0 && commit.isIdle) return null;
  return (
    <section className={styles.bar} aria-label={t('import:commits.next')}>
      <div role="status">
        {commit.isPending && <p>{t('import:commits.busy')}</p>}
        {commit.data && <Done answer={commit.data} />}
      </div>
      {commit.error && <Failure error={commit.error} />}
      {isLost && <p>{t('import:commits.lost')}</p>}
      {isSure && count > 0 ? (
        <>
          <p ref={question} tabIndex={-1}>
            <strong>{t('import:commits.confirm', { count })}</strong> {t('import:commits.mistakes')}{' '}
            {t('import:commits.waits')}
          </p>
          <div className={styles.actions}>
            <Button
              look="main"
              busy={commit.isPending}
              onClick={() =>
                commit.mutate(rows, {
                  onSuccess: () => {
                    setIsSure(false);
                    onChoose(new Set());
                  },
                })
              }
            >
              {t('import:commits.submit', { count })}
            </Button>
            <Button busy={commit.isPending} onClick={() => setIsSure(false)}>
              {t('import:commits.back')}
            </Button>
          </div>
        </>
      ) : (
        <div className={styles.actions}>
          <strong>{t('import:commits.chosen', { count })}</strong>
          {readyRows.length > count && (
            <Button onClick={() => onChoose(new Set(readyRows))}>
              {t('import:commits.all', { count: readyRows.length })}
            </Button>
          )}
          {count > 0 && (
            <>
              <Button onClick={() => onChoose(new Set())}>{t('import:commits.none')}</Button>
              <Button
                look="main"
                onClick={() => {
                  commit.reset();
                  setIsSure(true);
                }}
              >
                {t('import:commits.next')}
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function Done({ answer: { commit, before, waiting } }: { answer: ImportCommitted }) {
  const { t } = useTranslation();
  return (
    <p>
      {commit
        ? t('import:commits.done', {
            registered: commit.registered,
            onRecord: commit.onRecord,
            guardians: commit.guardians,
          })
        : t('import:commits.nothing')}{' '}
      {before > 0 && t('import:commits.before', { count: before })}{' '}
      {waiting.length > 0 && t('import:commits.waiting', { count: waiting.length })}
    </p>
  );
}
