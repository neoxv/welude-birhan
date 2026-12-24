import { useQuery } from '@tanstack/react-query';
import type { EditableDetails, PastValue, SpiritualDetails } from '@wbssms/shared/editing';
import type { ListName } from '@wbssms/shared/settings';
import { useTranslation } from 'react-i18next';
import { useDates } from '../../dates.ts';
import { listsQuery, useSettingNames } from '../../school.ts';

/** Every detail that can be edited. A form or a history has some of them. */
export type Details = EditableDetails & SpiritualDetails;
export type Field = keyof Details;

const listOf: Partial<Record<Field, ListName>> = {
  educationLevelId: 'education_levels',
  occupationId: 'occupations',
  employmentId: 'employment',
  skillIds: 'skills',
  repentanceStatusId: 'repentance_statuses',
};

/** Puts the details, as the API sends them, into words. */
export function useShownDetails() {
  const { t, i18n } = useTranslation();
  const { showDate } = useDates();
  const nameOf = useSettingNames();
  const { data } = useQuery(listsQuery);

  const label = (field: Field): string => {
    if (field === 'confessorFather' || field === 'repentanceStatusId') {
      return t(`spiritual:fields.${field}`);
    }
    return field === 'emergencyContact'
      ? t('editing:emergencyContact')
      : t(`people:fields.${field}`);
  };

  /** Undefined if nothing is recorded. */
  const show = (field: Field, value: PastValue | undefined): string | undefined => {
    if (value === null || value === undefined) return undefined;
    if (typeof value === 'object' && 'precision' in value) return showDate(value);
    if (typeof value === 'object' && 'phone' in value) return t('editing:contactAndPhone', value);
    const several = [value].flat();
    if (several.length === 0) return undefined;
    if (field === 'gender') return t(`people:genders.${several[0]}`);
    const list = listOf[field];
    if (!list) return several.join(', ');
    const items = data?.lists[list].filter(({ id }) => several.includes(id)) ?? [];
    return new Intl.ListFormat(i18n.language, { type: 'unit' }).format(
      items.map((item) => nameOf(`items.${list}`, item)),
    );
  };
  return { label, show };
}
