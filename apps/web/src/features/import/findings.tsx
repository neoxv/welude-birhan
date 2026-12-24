import type { ImportDuplicate, ImportRow } from '@wbssms/shared/import';
import { fullName } from '@wbssms/shared/people';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useColumnNames } from './import.ts';
import styles from './import.module.css';

/** Everything that the check has to say about a row, in plain words. */
export function Findings({ row }: { row: ImportRow }) {
  const { t, i18n } = useTranslation();
  const nameOf = useColumnNames();
  const { problems, duplicates, notices, missing } = row;
  if (problems.length + duplicates.length + notices.length + missing.length === 0) {
    return t('import:rows.nothing');
  }
  return (
    <ul className={styles.findings}>
      {problems.map(({ column, code }) => {
        const [area, reason] = code.split('.');
        const problem = t([`${area}:errors.${reason}`, 'app:errors.unexpected']);
        return (
          <li key={`${column} ${code}`}>
            {column ? t('import:problem', { column: nameOf(column), problem }) : problem}
          </li>
        );
      })}
      {duplicates.map((duplicate) => (
        <li key={duplicate.id}>
          <Likeness duplicate={duplicate} />
        </li>
      ))}
      {notices.map((notice) => (
        <li key={notice}>{t(`import:notices.${notice}`)}</li>
      ))}
      {missing.length > 0 && (
        <li>
          {t('import:missing', {
            details: new Intl.ListFormat(i18n.language).format(
              missing.map((detail) => t(`family:missing.${detail}`)),
            ),
          })}
        </li>
      )}
    </ul>
  );
}

/** Whom the person or guardian resembles, or who the guardian is. */
function Likeness({ duplicate }: { duplicate: ImportDuplicate }) {
  const { t } = useTranslation();
  const { about, isSame, person, row } = duplicate;
  const textOf = (where: 'register' | 'person' | 'guardian') =>
    isSame ? `import:same.${where}` : `import:duplicate.${about}.${where}`;
  const reasons = duplicate.reasons
    .map((each) => t([`import:reasons.${each}`, `duplicates:reasons.${each}`]))
    .join('; ');
  if (person) {
    return (
      <Trans
        i18nKey={textOf('register')}
        values={{ name: fullName(person), reasons }}
        components={{ who: <Link to={`/members/${person.id}`} /> }}
      />
    );
  }
  return row && t(textOf(row.as), { name: row.name, row: row.number, reasons });
}
