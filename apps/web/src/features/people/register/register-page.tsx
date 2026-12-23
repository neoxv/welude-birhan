import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { RecordedDate } from '@wbssms/shared/calendar';
import { isMinor, NewPerson, RegisteredPerson } from '@wbssms/shared/people';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { ApiFailure, request } from '../../../api.ts';
import { useDates } from '../../../dates.ts';
import { useWrongFields } from '../../../form.ts';
import { Button } from '../../../ui/button.tsx';
import { Failure } from '../../../ui/failure.tsx';
import { Page } from '../../../ui/page.tsx';
import { peopleKey } from '../people.ts';
import { JUST_REGISTERED } from '../profile/profile-page.tsx';
import { ContactFields } from './contact-fields.tsx';
import { readForm } from './draft.ts';
import { FamilyFields } from './family-fields.tsx';
import { OriginFields } from './origin-fields.tsx';
import { PersonFields } from './person-fields.tsx';
import styles from './register.module.css';
import { WorkFields } from './work-fields.tsx';

/** Registers a Learner. The essential details come first; everything else can wait. */
export function RegisterPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const [birthDate, setBirthDate] = useState<RecordedDate | null>(null);
  const { today } = useDates();
  const { isWrong, check, setWrong } = useWrongFields(form);
  const register = useMutation({
    mutationFn: (person: NewPerson) => request(RegisteredPerson, 'POST', '/people', person),
    onSuccess: ({ id }) => {
      void queryClient.invalidateQueries({ queryKey: peopleKey });
      return navigate(`/members/${id}`, { state: JUST_REGISTERED });
    },
    onError: (error) => {
      if (error instanceof ApiFailure) setWrong(error.fields.map(({ path }) => path));
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (register.isPending) return;
    const person = check(NewPerson, readForm(event.currentTarget));
    if (person) register.mutate(person);
  };

  return (
    <Page
      title={t('people:register.title')}
      actions={<Link to="/members">{t('people:list.all')}</Link>}
    >
      <p>{t('people:register.explanation')}</p>
      <form ref={form} className={styles.form} noValidate onSubmit={submit}>
        <PersonFields isWrong={isWrong} onBirthDate={setBirthDate} />
        {isMinor(birthDate, today) && <FamilyFields isWrong={isWrong} />}
        <ContactFields isWrong={isWrong} />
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
