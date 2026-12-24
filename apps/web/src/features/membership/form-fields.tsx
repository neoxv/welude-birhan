import { type FiledForm, FormType } from '@wbssms/shared/membership';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Draft, IsWrong } from '../../form.ts';
import { useDates } from '../../dates.ts';
import { CheckField } from '../../ui/check-field.tsx';
import { DateField, type DateFieldValue } from '../../ui/date-field.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { TextField } from '../../ui/text-field.tsx';
import styles from './membership.module.css';

interface ChoiceProps {
  value: FormType | undefined;
  onChange: (type: FormType | undefined) => void;
}

/** Whether a newcomer files a Form at once, and which. */
export function FormChoice({ value, onChange }: ChoiceProps) {
  const { t } = useTranslation();
  const options = useFormOptions(FormType.options);
  return (
    <div className={styles.part}>
      <SelectField
        label={t('membership:form.join')}
        // The type goes with the fields of the Form.
        name=""
        emptyOption={t('membership:form.asLearner')}
        options={options}
        value={value ?? ''}
        onChange={(event) => onChange(typeIn(event.target.value))}
        hint={value ? undefined : t('membership:form.joinHint')}
      />
      {value && <p>{t(`membership:rules.${value}`)}</p>}
    </div>
  );
}

export function useFormOptions(types: readonly FormType[]) {
  const { t } = useTranslation();
  return types.map((type) => ({ value: type, label: t(`membership:forms.${type}`) }));
}

export const typeIn = (value: string) => FormType.safeParse(value).data;

interface Props {
  type: FormType;
  /** Goes before the name of each input: `form.`, or nothing. */
  prefix: string;
  isWrong: IsWrong;
  /** One on record that is corrected. The old paper ID is then no part of it. */
  filed?: FiledForm;
}

type EvidenceField = 'formerSchool' | 'letterReference' | 'churchEducation' | 'decisionReference';

/** What a Form of this type asks for. The inputs are named after the fields of `Form`. */
export function FormFields({ type, prefix, isWrong, filed }: Props) {
  const { t } = useTranslation();
  const [basis, setBasis] = useState(
    filed?.type === 'temporary' ? (filed.formerSchool ? 'transfer' : 'first_semester') : '',
  );
  const [isClergy, setIsClergy] = useState(!!filed?.churchEducation);

  /** Another type of Form asks for something else, which nobody has confirmed yet. */
  const isConfirmed = (field: string) =>
    filed?.type === type && (field !== 'completionVerified' || !!filed.completionVerified);
  const onRecord = (field: EvidenceField | 'clergy.churchEducation' | 'oldPaperId') =>
    field === 'oldPaperId'
      ? ''
      : (filed?.[field === 'clergy.churchEducation' ? 'churchEducation' : field] ?? '');
  const confirm = (
    field: 'completionVerified' | 'believerDeclared' | 'bylawsAccepted',
    label: string,
  ) => (
    <CheckField
      label={label}
      name={`${prefix}${field}`}
      value="true"
      defaultChecked={isConfirmed(field)}
      error={isWrong(`${prefix}${field}`) ? t('membership:form.confirmMissing') : undefined}
    />
  );
  const text = (
    field: EvidenceField | 'clergy.churchEducation' | 'oldPaperId',
    label: string,
    hint?: string,
    error?: string,
  ) => (
    <TextField
      label={label}
      name={`${prefix}${field}`}
      defaultValue={onRecord(field)}
      autoComplete="off"
      hint={hint}
      error={isWrong(`${prefix}${field}`) ? (error ?? t('membership:form.textMissing')) : undefined}
    />
  );

  return (
    <div className={styles.part}>
      <input type="hidden" name={`${prefix}type`} value={type} />
      {type === 'temporary' && (
        <>
          <SelectField
            label={t('membership:form.basis')}
            name={`${prefix}basis`}
            emptyOption={t('people:form.choose')}
            options={(['first_semester', 'transfer'] as const).map((value) => ({
              value,
              label: t(`membership:bases.${value}`),
            }))}
            value={basis}
            onChange={(event) => setBasis(event.target.value)}
            error={isWrong(`${prefix}basis`) ? t('membership:form.basisMissing') : undefined}
          />
          {basis === 'first_semester' &&
            confirm('completionVerified', t('membership:form.semesterVerified'))}
          {basis === 'transfer' && (
            <div className={styles.fields}>
              {text(
                'formerSchool',
                t('membership:fields.formerSchool'),
                undefined,
                t('membership:form.schoolMissing'),
              )}
              {text(
                'letterReference',
                t('membership:fields.letterReference'),
                t('membership:form.referenceHint'),
              )}
            </div>
          )}
        </>
      )}
      {type === 'permanent' && (
        <>
          <div>
            {confirm('completionVerified', t('membership:form.yearVerified'))}
            {confirm('believerDeclared', t('membership:form.believerDeclared'))}
            {confirm('bylawsAccepted', t('membership:form.bylawsAccepted'))}
            {/* With this name, proof that is left out is found missing, not ignored. */}
            <CheckField
              label={t('membership:form.clergy')}
              name={`${prefix}clergy.isClergy`}
              value="true"
              checked={isClergy}
              onChange={(event) => setIsClergy(event.target.checked)}
            />
          </div>
          {isClergy &&
            text(
              'clergy.churchEducation',
              t('membership:fields.churchEducation'),
              t('membership:form.churchEducationHint'),
            )}
        </>
      )}
      {type === 'honorary' &&
        text(
          'decisionReference',
          t('membership:fields.decisionReference'),
          t('membership:form.referenceHint'),
        )}
      {!filed && (
        <>
          <PaperDate
            name={`${prefix}filedOn`}
            error={isWrong(`${prefix}filedOn`) ? t('membership:form.filedOnMissing') : undefined}
          />
          {text(
            'oldPaperId',
            t('membership:fields.oldPaperId'),
            t('membership:form.oldPaperIdHint'),
          )}
        </>
      )}
    </div>
  );
}

/** The day from which the Form counts: today, unless the paper is older. */
function PaperDate({ name, error }: { name: string; error: string | undefined }) {
  const { t } = useTranslation();
  const { today } = useDates();
  const [start] = useState({ date: today, precision: 'day' as const });
  const [value, setValue] = useState<DateFieldValue>(start);
  return (
    <>
      <DateField
        label={t('membership:form.filedOn')}
        defaultValue={start}
        onChange={setValue}
        hint={t('membership:form.filedOnHint')}
        error={error}
      />
      {/* A field that was emptied is found wrong. Left out, it would mean today. */}
      <input type="hidden" name={name} value={typeof value === 'object' ? value.date : 'none'} />
    </>
  );
}

/** Gives the ticked boxes among the inputs above the value that the contract expects. */
export const readFormFields = (draft: Draft = {}): Draft =>
  Object.fromEntries(
    Object.entries(draft).map(([field, value]) => [field, value === 'true' ? true : value]),
  );
