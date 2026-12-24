import type { SessionPeople } from '@wbssms/shared/attendance';
import { fullName } from '@wbssms/shared/people';
import { useTranslation } from 'react-i18next';
import { useSectionNames } from '../people/people.ts';

export type PersonAt = SessionPeople['items'][number];

/** What every table of the people at a Session says about them. */
export function usePersonColumns() {
  const { t } = useTranslation();
  const sectionName = useSectionNames();
  return {
    name: {
      label: t('attendance:fields.name'),
      cell: ({ person }: PersonAt) => fullName(person),
    },
    number: {
      label: t('attendance:session.number'),
      cell: ({ person }: PersonAt) => person.memberNumber ?? t('people:learner'),
    },
    section: {
      label: t('people:fields.sectionId'),
      cell: ({ person }: PersonAt) =>
        person.sectionId ? sectionName(person.sectionId) : t('people:section.none'),
    },
    method: {
      label: t('attendance:fields.method'),
      cell: ({ record }: PersonAt) =>
        record?.reason
          ? t('attendance:session.byName', {
              reason: t(`attendance:reasons.${record.reason}`),
              username: record.recordedBy,
            })
          : record?.method && t('attendance:session.byCard', { username: record.recordedBy }),
    },
  };
}
