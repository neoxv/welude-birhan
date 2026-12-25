import { queryOptions, useQuery } from '@tanstack/react-query';
import { RecordedSpiritualDetails, SpiritualHistory } from '@wbssms/shared/editing';
import type { PersonProfile } from '@wbssms/shared/people';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { Button } from '../../ui/button.tsx';
import { Facts } from '../../ui/facts.tsx';
import { Failure } from '../../ui/failure.tsx';
import { EditablePart, type InputsProps, type Part } from '../editing/editable-part.tsx';
import styles from '../editing/editing.module.css';
import { HistoryTable } from '../editing/history.tsx';
import { DetailChoice, DetailText } from '../editing/inputs.tsx';
import { useShownDetails } from '../editing/shown-details.ts';
import { useAccess } from '../identity/session.ts';
import { peopleKey } from '../people/people.ts';
import { Recorded } from '../people/profile/recorded.tsx';

const pathOf = (personId: string) => `/people/${personId}/spiritual-details`;
const spiritualKey = (personId: string) => [...peopleKey, 'spiritual', personId];

// Each request is logged as a view, which coming back to the window is not.
const asked = { refetchOnWindowFocus: false } as const;
const detailsQuery = (personId: string) =>
  queryOptions({
    ...asked,
    queryKey: [...spiritualKey(personId), 'details'],
    queryFn: () => request(RecordedSpiritualDetails, 'GET', pathOf(personId)),
  });
const historyQuery = (personId: string) =>
  queryOptions({
    ...asked,
    queryKey: [...spiritualKey(personId), 'history'],
    queryFn: () => request(SpiritualHistory, 'GET', `${pathOf(personId)}/history`),
  });

const part: Part = {
  title: 'editing:editSpiritual',
  fields: ['confessorFather', 'repentanceStatusId'],
  inputs: SpiritualInputs,
};

/** What HR alone knows about a person. Nobody else is told that this tab exists. */
export function SpiritualTab({ person }: { person: PersonProfile }) {
  const { t } = useTranslation();
  const access = useAccess();
  const { label, show } = useShownDetails();
  const [showsHistory, setShowsHistory] = useState(false);
  const { data, error, refetch } = useQuery(detailsQuery(person.id));
  if (error) return <Failure error={error} onRetry={() => void refetch()} />;
  if (!data) return <p>{t('app:loading')}</p>;

  return (
    <>
      <p>{t('spiritual:onlyHr')}</p>
      <EditablePart
        part={part}
        path={pathOf(person.id)}
        schema={RecordedSpiritualDetails}
        mayEdit={access.may('spiritual_details.edit', person)}
      >
        <Facts
          framed
          facts={(['confessorFather', 'repentanceStatusId'] as const).map((field) => [
            label(field),
            <Recorded>{show(field, data.details[field])}</Recorded>,
          ])}
        />
      </EditablePart>
      <section className={styles.part}>
        <h2>{t('editing:history.title')}</h2>
        {/* Past details are seen, and logged as seen, only by whoever asks for them. */}
        {showsHistory ? (
          <History personId={person.id} />
        ) : (
          <div>
            <Button onClick={() => setShowsHistory(true)}>{t('spiritual:showHistory')}</Button>
          </div>
        )}
      </section>
    </>
  );
}

function SpiritualInputs({ start, isWrong }: InputsProps) {
  return (
    <div className={styles.fields}>
      <DetailText start={start} isWrong={isWrong} field="confessorFather" kind="name" />
      <DetailChoice start={start} field="repentanceStatusId" list="repentance_statuses" />
    </div>
  );
}

function History({ personId }: { personId: string }) {
  const { t } = useTranslation();
  const { data, error, refetch } = useQuery(historyQuery(personId));
  if (error) return <Failure error={error} onRetry={() => void refetch()} />;
  if (!data) return <p>{t('app:loading')}</p>;
  if (data.items.length === 0) return <p>{t('editing:history.noneSpiritual')}</p>;
  return <HistoryTable entries={data.items} />;
}
