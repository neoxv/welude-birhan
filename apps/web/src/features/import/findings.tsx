import { formatDate } from '@wbssms/shared/calendar';
import type { ImportDate, ImportDuplicate, ImportRow } from '@wbssms/shared/import';
import { fullName } from '@wbssms/shared/people';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useColumnNames, useReasons } from './import.ts';
import styles from './import.module.css';

/** Everything that the check has to say about a row, in plain words. */
export function Findings({ row }: { row: ImportRow }) {
  const { t, i18n } = useTranslation();
  const nameOf = useColumnNames();
  /** In both calendars, so that a Gregorian date stands out by its year. */
  const textOf = ({ date, asGregorian }: ImportDate) => {
    const meant = asGregorian ?? date!;
    return t(`import:dates.${asGregorian ? 'onlyGregorian' : 'understood'}`, {
      ethiopian: formatDate(meant, 'ethiopian', t),
      gregorian: formatDate(meant, 'gregorian', t),
    });
  };
  const { problems, duplicates, notices, missing, committed } = row;
  const dates = row.dates.filter(({ date, asGregorian }) => date ?? asGregorian);
  const isKnown = committed?.outcome === 'on_record';
  if (
    !isKnown &&
    [problems, duplicates, notices, dates, missing].every(({ length }) => length === 0)
  ) {
    return t('import:rows.nothing');
  }
  return (
    <ul className={styles.findings}>
      {isKnown && <li>{t('import:answered.known')}</li>}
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
        <li key={duplicate.id} className={duplicate.isSame ? styles.taken : undefined}>
          <Likeness duplicate={duplicate} />{' '}
          {duplicate.answer && t(`import:answered.${duplicate.answer}`)}
        </li>
      ))}
      {notices.map((notice) => (
        <li key={notice}>{t(`import:notices.${notice}`)}</li>
      ))}
      {dates.map((date) => (
        <li key={date.column}>
          {t('import:problem', { column: nameOf(date.column), problem: textOf(date) })}
        </li>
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
  const reasons = useReasons()(duplicate);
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
