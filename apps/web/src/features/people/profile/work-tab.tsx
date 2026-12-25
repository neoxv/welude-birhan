import { useQuery } from '@tanstack/react-query';
import type { PersonProfile } from '@wbssms/shared/people';
import type { ListName } from '@wbssms/shared/settings';
import { useTranslation } from 'react-i18next';
import { listsQuery, useSettingNames } from '../../../school.ts';
import { Failure } from '../../../ui/failure.tsx';
import { Facts } from '../../../ui/facts.tsx';
import { PersonPart } from '../../editing/person-part.tsx';
import { Recorded } from './recorded.tsx';

export function WorkTab({ person }: { person: PersonProfile }) {
  const { t, i18n } = useTranslation();
  const nameOf = useSettingNames();
  const { data, error, refetch } = useQuery(listsQuery);
  const { work } = person;
  if (error) return <Failure error={error} onRetry={() => void refetch()} />;
  if (!work || !data) return <p>{t('app:loading')}</p>;

  const names = (list: ListName, ids: readonly (string | null)[]) => {
    const items = data.lists[list].filter(({ id }) => ids.includes(id));
    return new Intl.ListFormat(i18n.language, { type: 'unit' }).format(
      items.map((item) => nameOf(`items.${list}`, item)),
    );
  };
  return (
    <PersonPart person={person} part="work">
      <Facts
        framed
        facts={[
          [
            t('people:fields.educationLevelId'),
            <Recorded>{names('education_levels', [work.educationLevelId])}</Recorded>,
          ],
          [t('people:fields.fieldOfStudy'), <Recorded>{work.fieldOfStudy}</Recorded>],
          [
            t('people:fields.occupationId'),
            <Recorded>{names('occupations', [work.occupationId])}</Recorded>,
          ],
          [
            t('people:fields.employmentId'),
            <Recorded>{names('employment', [work.employmentId])}</Recorded>,
          ],
          [t('people:fields.skillIds'), <Recorded>{names('skills', work.skillIds)}</Recorded>],
        ]}
      />
    </PersonPart>
  );
}
