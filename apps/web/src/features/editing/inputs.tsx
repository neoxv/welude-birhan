import { useQuery } from '@tanstack/react-query';
import { recordBirth } from '@wbssms/shared/calendar';
import { Gender } from '@wbssms/shared/people';
import type { ListName } from '@wbssms/shared/settings';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDates } from '../../dates.ts';
import { listsQuery, useSettingNames } from '../../school.ts';
import { Choices } from '../../ui/choices.tsx';
import { DateField, type DateFieldValue } from '../../ui/date-field.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { TextField } from '../../ui/text-field.tsx';
import type { InputsProps } from './editable-part.tsx';
import styles from './editing.module.css';
import { type Field, useShownDetails } from './shown-details.ts';

const MAX_PHONES = 5;

/** One line of text. `kind` says what is wrong with it if it is refused. */
export function DetailText({
  field,
  kind = 'text',
  start,
  isWrong,
}: InputsProps & { field: Field; kind?: 'text' | 'name' }) {
  const { t } = useTranslation();
  const { label } = useShownDetails();
  return (
    <TextField
      label={label(field)}
      name={field}
      autoComplete="off"
      defaultValue={(start[field] as string | null | undefined) ?? ''}
      error={isWrong(field) ? t(`people:form.${kind}Wrong`) : undefined}
    />
  );
}

/** An item of a list: those on offer, and the one that the person has. */
export function DetailChoice({
  field,
  list,
  start,
}: Pick<InputsProps, 'start'> & { field: Field; list: ListName }) {
  const { t } = useTranslation();
  const { label } = useShownDetails();
  const chosen = start[field] as string | null | undefined;
  return (
    <SelectField
      label={label(field)}
      name={field}
      emptyOption={t('people:form.unknown')}
      defaultValue={chosen ?? ''}
      options={useOffered(list, [chosen])}
    />
  );
}

function useOffered(list: ListName, chosen: readonly (string | null | undefined)[]) {
  const nameOf = useSettingNames();
  const { data } = useQuery(listsQuery);
  return (data?.lists[list] ?? [])
    .filter(({ id, retired }) => !retired || chosen.includes(id))
    .map((item) => ({ value: item.id, label: nameOf(`items.${list}`, item) }));
}

function PhoneField({
  label,
  name,
  start,
  isWrong,
}: Omit<InputsProps, 'start'> & { label: string; name: string; start: string | undefined }) {
  const { t } = useTranslation();
  return (
    <TextField
      label={label}
      name={name}
      type="tel"
      autoComplete="off"
      defaultValue={start ?? ''}
      error={isWrong(name) ? t('people:form.phoneWrong') : undefined}
    />
  );
}

export function OverviewInputs({ start, isWrong }: InputsProps) {
  const { t } = useTranslation();
  const both = { start, isWrong };
  return (
    <div className={styles.part}>
      <div className={styles.fields}>
        <DetailText {...both} field="givenName" kind="name" />
        <DetailText {...both} field="fatherName" kind="name" />
        <DetailText {...both} field="grandfatherName" kind="name" />
      </div>
      <SelectField
        label={t('people:fields.gender')}
        name="gender"
        emptyOption={t('people:form.unknown')}
        defaultValue={start.gender ?? ''}
        options={Gender.options.map((gender) => ({
          value: gender,
          label: t(`people:genders.${gender}`),
        }))}
        error={isWrong('gender') ? t('people:form.genderMissing') : undefined}
      />
      <BirthDateInput {...both} />
      <div className={styles.fields}>
        <DetailText {...both} field="baptismalName" kind="name" />
        <DetailText {...both} field="placeOfBirth" />
      </div>
    </div>
  );
}

function BirthDateInput({ start, isWrong }: InputsProps) {
  const { t } = useTranslation();
  const { today } = useDates();
  const recorded = start.birthDate ?? undefined;
  const [typed, setTyped] = useState<DateFieldValue>(recorded);
  const isComing = typed && typed !== 'invalid' && !recordBirth(typed, today);
  const problem = () => {
    if (isComing) return t('people:errors.birth_date_in_future');
    if (!isWrong('birthDate')) return undefined;
    // The API may have refused a date that is right in itself. It says why below the form.
    return typed && typed !== 'invalid' ? undefined : t('people:form.birthDateMissing');
  };
  return (
    <>
      <DateField
        label={t('people:fields.birthDate')}
        approximate
        defaultValue={recorded}
        onChange={setTyped}
        hint={t('editing:sectionStays')}
        error={problem()}
      />
      {/* What is not a date yet is sent as something that is not one, and so found wrong. */}
      {typed === 'invalid' && <input type="hidden" name="birthDate.date" value="invalid" />}
      {typed && typed !== 'invalid' && (
        <>
          <input type="hidden" name="birthDate.date" value={typed.date} />
          <input type="hidden" name="birthDate.precision" value={typed.precision} />
        </>
      )}
    </>
  );
}

export function ContactInputs({ start, isWrong }: InputsProps) {
  const { t } = useTranslation();
  const both = { start, isWrong };
  const phones = start.phones ?? [];
  // Those on record, and room for another.
  const places = Math.min(phones.length + 1, MAX_PHONES);
  return (
    <div className={styles.part}>
      <div className={styles.fields}>
        {Array.from({ length: places }, (_, index) => (
          <PhoneField
            key={index}
            label={
              index === 0 ? t('editing:firstPhone') : t('editing:phone', { number: index + 1 })
            }
            name={`phones.${index}`}
            start={phones[index]}
            isWrong={isWrong}
          />
        ))}
      </div>
      <div className={styles.fields}>
        <DetailText {...both} field="subCity" />
        <DetailText {...both} field="woreda" />
        <DetailText {...both} field="kebele" />
        <DetailText {...both} field="houseNumber" />
        <DetailText {...both} field="landmark" />
      </div>
      <div className={styles.fields}>
        <TextField
          label={t('people:fields.emergencyName')}
          name="emergencyContact.name"
          autoComplete="off"
          defaultValue={start.emergencyContact?.name ?? ''}
          error={isWrong('emergencyContact.name') ? t('people:form.nameWrong') : undefined}
        />
        <PhoneField
          label={t('people:fields.emergencyPhone')}
          name="emergencyContact.phone"
          start={start.emergencyContact?.phone}
          isWrong={isWrong}
        />
      </div>
    </div>
  );
}

export function WorkInputs({ start, isWrong }: InputsProps) {
  const { t } = useTranslation();
  const chosen = start.skillIds ?? [];
  const skills = useOffered('skills', chosen);
  return (
    <div className={styles.part}>
      <div className={styles.fields}>
        <DetailChoice start={start} field="educationLevelId" list="education_levels" />
        <DetailText start={start} isWrong={isWrong} field="fieldOfStudy" />
        <DetailChoice start={start} field="occupationId" list="occupations" />
        <DetailChoice start={start} field="employmentId" list="employment" />
      </div>
      <Choices legend={t('people:fields.skillIds')}>
        <div>
          {skills.map(({ value, label }) => (
            <label key={value}>
              <input
                type="checkbox"
                name="skillIds[]"
                value={value}
                defaultChecked={chosen.includes(value)}
              />
              {label}
            </label>
          ))}
        </div>
      </Choices>
    </div>
  );
}
