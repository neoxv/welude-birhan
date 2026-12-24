import type { ReportFormat } from '@wbssms/shared/reports';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { type FileToSave, useSaveReport } from './reports.ts';
import styles from './reports.module.css';

interface Props {
  /** What can be saved, each in several formats. */
  reports: (FileToSave & { name: string; formats: readonly ReportFormat[] })[];
  /** Choices about what is in the files. */
  children?: ReactNode;
}

/** Buttons that save what the page shows as a file. */
export function SaveFiles({ reports, children }: Props) {
  const { t } = useTranslation();
  const save = useSaveReport();
  return (
    <section className={styles.save}>
      <h2>{t('reports:save.title')}</h2>
      {children}
      {reports.map(({ name, formats, path, asked }) => (
        <div key={path} className={styles.actions}>
          {formats.map((format) => (
            <Button
              key={format}
              busy={save.isPending}
              onClick={() => save.mutate({ path, asked: { ...asked, format } })}
            >
              {t('reports:save.as', { report: name, format: t(`reports:formats.${format}`) })}
            </Button>
          ))}
        </div>
      ))}
      <Notice>
        {save.isPending
          ? t('reports:save.working')
          : save.isSuccess
            ? t('reports:save.done')
            : undefined}
      </Notice>
      {save.error && <Failure error={save.error} />}
      <p>{t('reports:save.logged')}</p>
    </section>
  );
}
