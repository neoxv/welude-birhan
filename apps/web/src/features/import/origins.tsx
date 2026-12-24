import { useQuery } from '@tanstack/react-query';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useDates } from '../../dates.ts';
import { useAccess } from '../identity/session.ts';
import { originsQuery } from './import.ts';

/** The file and row from which a person was imported. Nothing for anyone else. An Auditor gets no link. */
export function Origins({ personId }: { personId: string }) {
  const { t } = useTranslation();
  const { showMoment } = useDates();
  const mayOpen = useAccess().may('import.upload');
  const { data } = useQuery(originsQuery(personId));
  if (!data || data.items.length === 0) return null;
  return (
    <section aria-labelledby="import-origins">
      <h3 id="import-origins">{t('import:origins.title')}</h3>
      <ul>
        {data.items.map(({ batchId, fileName, row, as, committedAt, committedBy }) => (
          <li key={`${batchId} ${row} ${as}`}>
            <Trans
              i18nKey={`import:origins.${as}`}
              values={{ row, name: fileName, date: showMoment(committedAt), username: committedBy }}
              components={{ file: mayOpen ? <Link to={`/members/import/${batchId}`} /> : <span /> }}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
