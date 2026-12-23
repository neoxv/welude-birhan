import { useQuery } from '@tanstack/react-query';
import { ageOn, recordBirth, type RecordedDate } from '@wbssms/shared/calendar';
import { Gender } from '@wbssms/shared/people';
import { sectionForAge } from '@wbssms/shared/settings';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDates } from '../../../dates.ts';
import { sectionsQuery, useSettingNames } from '../../../school.ts';
import { DateField, type DateFieldValue } from '../../../ui/date-field.tsx';
import { SelectField } from '../../../ui/select-field.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import { useAccess } from '../../identity/session.ts';
import type { PartProps } from './draft.ts';
import styles from './register.module.css';

interface Props extends PartProps {
  /** Tells the other parts, such as whether the person needs a guardian. */
  onBirthDate: (birthDate: RecordedDate | null) => void;
}

/** Who the person is, and the Section that follows from their age. */
export function PersonFields({ isWrong, onBirthDate }: Props) {
  const { t } = useTranslation();
  const { today } = useDates();
  const [typed, setTyped] = useState<DateFieldValue>();
  const recorded = typed === 'invalid' ? undefined : typed;
  const birthDate = recorded && recordBirth(recorded, today);

  const birthDateProblem = () => {
    if (recorded && !birthDate) return t('people:errors.birth_date_in_future');
    return !birthDate && isWrong('personal.birthDate')
      ? t('people:form.birthDateMissing')
      : undefined;
  };
  const name = (field: 'givenName' | 'fatherName' | 'grandfatherName') => (
    <TextField
      label={t(`people:fields.${field}`)}
      name={field}
      autoComplete="off"
      error={isWrong(field) ? t('people:form.nameWrong') : undefined}
    />
  );

  return (
    <div className={styles.part}>
      <div className={styles.fields}>
        {name('givenName')}
        {name('fatherName')}
        {name('grandfatherName')}
      </div>
      <SelectField
        label={t('people:fields.gender')}
        name="personal.gender"
        emptyOption={t('people:form.choose')}
        options={Gender.options.map((gender) => ({
          value: gender,
          label: t(`people:genders.${gender}`),
        }))}
        error={isWrong('personal.gender') ? t('people:form.genderMissing') : undefined}
      />
      <DateField
        label={t('people:fields.birthDate')}
        approximate
        onChange={(value) => {
          setTyped(value);
          onBirthDate((value && value !== 'invalid' && recordBirth(value, today)) || null);
        }}
        error={birthDateProblem()}
      />
      {birthDate && (
        <>
          <input type="hidden" name="personal.birthDate.date" value={birthDate.date} />
          <input type="hidden" name="personal.birthDate.precision" value={birthDate.precision} />
        </>
      )}
      {/* Another birth date starts from its own suggestion. */}
      <SectionField key={birthDate?.date} birthDate={birthDate} />
    </div>
  );
}

function SectionField({ birthDate }: { birthDate: RecordedDate | undefined }) {
  const { t } = useTranslation();
  const { today } = useDates();
  const access = useAccess();
  const nameOf = useSettingNames();
  const { data } = useQuery(sectionsQuery);
  const [chosen, setChosen] = useState<string>();
  const sections = data?.items ?? [];

  const age = birthDate && ageOn(birthDate.date, today);
  const suggested = age === undefined ? undefined : sectionForAge(sections, age);
  if (data && age !== undefined && !suggested)
    return <p>{t('people:section.tooYoung', { age })}</p>;

  const offered = sections.filter(({ id }) => access.may('people.register', { sectionId: id }));
  return (
    <SelectField
      label={t('people:fields.sectionId')}
      name="sectionId"
      emptyOption={t('people:section.byAge')}
      options={offered.map((section) => ({
        value: section.id,
        label: nameOf('sections', section),
      }))}
      value={chosen ?? suggested?.id ?? ''}
      onChange={(event) => setChosen(event.target.value)}
      hint={
        suggested
          ? t('people:section.suggested', { section: nameOf('sections', suggested), age })
          : t('people:section.hint')
      }
    />
  );
}
