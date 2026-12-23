import { useMutation, useQueryClient } from '@tanstack/react-query';
import { isMinor, type RecordedDate } from '@wbssms/shared/calendar';
import { type FormType, NewMember, RegisteredMember } from '@wbssms/shared/membership';
import { NewPerson, RegisteredPerson } from '@wbssms/shared/people';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { ApiFailure, request } from '../../../api.ts';
import { useDates } from '../../../dates.ts';
import { useWrongFields } from '../../../form.ts';
import { Button } from '../../../ui/button.tsx';
import { Failure } from '../../../ui/failure.tsx';
import { Page } from '../../../ui/page.tsx';
import { FormChoice, FormFields, readFormFields } from '../../membership/form-fields.tsx';
import { peopleKey } from '../people.ts';
import { justRegistered } from '../profile/profile-page.tsx';
import { ContactFields } from './contact-fields.tsx';
import { readForm } from './draft.ts';
import { FamilyFields } from './family-fields.tsx';
import { OriginFields } from './origin-fields.tsx';
import { PersonFields } from './person-fields.tsx';
import styles from './register.module.css';
import { WorkFields } from './work-fields.tsx';

/** Registers a Learner, or a Member with their Form. The essential details come first. */
export function RegisterPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const [birthDate, setBirthDate] = useState<RecordedDate | null>(null);
  const [formType, setFormType] = useState<FormType>();
  const { today } = useDates();
  const { isWrong, check, setWrong } = useWrongFields(form);
  const register = useMutation({
    mutationFn: (person: NewPerson | NewMember) =>
      'form' in person
        ? request(RegisteredMember, 'POST', '/members', person)
        : request(RegisteredPerson, 'POST', '/people', person),
    onSuccess: (registered: RegisteredPerson | RegisteredMember) => {
      void queryClient.invalidateQueries({ queryKey: peopleKey });
      const memberNumber = 'memberNumber' in registered ? registered.memberNumber : undefined;
      return navigate(`/members/${registered.id}`, { state: justRegistered(memberNumber) });
    },
    onError: (error) => {
      if (error instanceof ApiFailure) setWrong(error.fields.map(({ path }) => path));
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (register.isPending) return;
    const draft = readForm(event.currentTarget);
    const person = formType
      ? check(NewMember, { ...draft, form: readFormFields(draft.form) })
      : check(NewPerson, draft);
    if (person) register.mutate(person);
  };

  return (
    <Page
      title={t('people:register.title')}
      actions={<Link to="/members">{t('people:list.all')}</Link>}
    >
      <p>{t('people:register.explanation')}</p>
      <form ref={form} className={styles.form} noValidate onSubmit={submit}>
        <FormChoice value={formType} onChange={setFormType} />
        <PersonFields isWrong={isWrong} onBirthDate={setBirthDate} />
        {isMinor(birthDate, today) && <FamilyFields isWrong={isWrong} />}
        <ContactFields isWrong={isWrong} />
        {formType && (
          <section className={styles.part} aria-labelledby="form">
            <h2 id="form">{t(`membership:forms.${formType}`)}</h2>
            <FormFields key={formType} type={formType} prefix="form." isWrong={isWrong} />
          </section>
        )}
        <OriginFields isWrong={isWrong} />
        <WorkFields isWrong={isWrong} />
        {register.error && <Failure error={register.error} />}
        <Button type="submit" look="main" busy={register.isPending}>
          {t('people:register.submit')}
        </Button>
      </form>
    </Page>
  );
}
