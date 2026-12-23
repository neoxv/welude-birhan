import { useQuery } from '@tanstack/react-query';
import { sectionScopeOf } from '@wbssms/shared/access';
import { type NewGrant, Role, UserAccount } from '@wbssms/shared/identity';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { sectionsQuery, useSettingNames } from '../../school.ts';
import { Button } from '../../ui/button.tsx';
import { DateField, type DateFieldHandle, type DateFieldValue } from '../../ui/date-field.tsx';
import { Failure } from '../../ui/failure.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { useUserChange } from './users.ts';
import styles from './users.module.css';

interface Props {
  userId: string;
  onBegin: () => void;
  onGranted: () => void;
}

export function GrantForm({ userId, onBegin, onGranted }: Props) {
  const { t } = useTranslation();
  const nameOf = useSettingNames();
  const sections = useQuery(sectionsQuery);
  const [role, setRole] = useState<Role>();
  const [roleMissing, setRoleMissing] = useState(false);
  const [startsOn, setStartsOn] = useState<DateFieldValue>();
  const [endsOn, setEndsOn] = useState<DateFieldValue>();
  const roleField = useRef<HTMLSelectElement>(null);
  const section = useRef<HTMLSelectElement>(null);
  const startField = useRef<DateFieldHandle>(null);
  const endField = useRef<DateFieldHandle>(null);
  const grant = useUserChange((details: NewGrant) =>
    request(UserAccount, 'POST', `/users/${userId}/grants`, details),
  );

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (grant.isPending) return;
    setRoleMissing(!role);
    if (!role) return roleField.current?.focus();
    if (startsOn === 'invalid') return startField.current?.focus();
    if (endsOn === 'invalid') return endField.current?.focus();
    const sectionId = section.current?.value;
    onBegin();
    grant.mutate(
      {
        role,
        ...(sectionId && { sectionId }),
        ...(startsOn && { startsOn: startsOn.date }),
        ...(endsOn && { endsOn: endsOn.date }),
      },
      { onSuccess: onGranted },
    );
  };

  return (
    <form className={styles.form} noValidate onSubmit={submit}>
      {sections.error && <Failure error={sections.error} onRetry={() => void sections.refetch()} />}
      {grant.error && <Failure error={grant.error} />}
      <SelectField
        ref={roleField}
        label={t('identity:grants.role')}
        name="role"
        value={role ?? ''}
        onChange={({ target }) => {
          setRole(Role.safeParse(target.value).data);
          setRoleMissing(false);
        }}
        emptyOption={t('identity:grantForm.chooseRole')}
        options={Role.options.map((value) => ({ value, label: t(`identity:roles.${value}`) }))}
        hint={role && t(`identity:roleDescriptions.${role}`)}
        error={roleMissing ? t('identity:grantForm.chooseRole') : undefined}
      />
      {role && sectionScopeOf[role] !== 'none' && (
        <SelectField
          ref={section}
          label={t('identity:grantForm.section')}
          name="sectionId"
          emptyOption={t(
            sectionScopeOf[role] === 'required'
              ? 'identity:grantForm.chooseSection'
              : 'identity:grants.wholeSchool',
          )}
          options={(sections.data?.items ?? []).map((choice) => ({
            value: choice.id,
            label: nameOf('sections', choice),
          }))}
          hint={t(
            sectionScopeOf[role] === 'required'
              ? 'identity:grantForm.sectionRequired'
              : 'identity:grantForm.sectionPossible',
          )}
        />
      )}
      <DateField
        ref={startField}
        label={t('identity:grantForm.startsOn')}
        onChange={setStartsOn}
        hint={t('identity:grantForm.startsOnHint')}
      />
      <DateField
        ref={endField}
        label={t('identity:grantForm.endsOn')}
        onChange={setEndsOn}
        hint={t('identity:grantForm.endsOnHint')}
      />
      <Button type="submit" look="main" busy={grant.isPending}>
        {t('identity:grantForm.submit')}
      </Button>
    </form>
  );
}
