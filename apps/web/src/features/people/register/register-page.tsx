import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type NewPerson, RegisteredPerson } from '@wbssms/shared/people';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { request } from '../../../api.ts';
import { Button } from '../../../ui/button.tsx';
import { Failure } from '../../../ui/failure.tsx';
import { Page } from '../../../ui/page.tsx';
import { peopleKey } from '../people.ts';
import { JUST_REGISTERED } from '../profile/profile-page.tsx';
import { ContactFields } from './contact-fields.tsx';
import { readForm } from './draft.ts';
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
  const [wrong, setWrong] = useState<string[]>([]);
  const register = useMutation({
    mutationFn: (person: NewPerson) => request(RegisteredPerson, 'POST', '/people', person),
    onSuccess: ({ id }) => {
      void queryClient.invalidateQueries({ queryKey: peopleKey });
      return navigate(`/members/${id}`, { state: JUST_REGISTERED });
    },
  });

  // Goes to the first field that is wrong, once it says so, and opens the part that it is in.
  useEffect(() => {
    const first = form.current?.querySelector<HTMLElement>('[aria-invalid]');
    first?.closest('details')?.setAttribute('open', '');
    first?.focus();
  }, [wrong]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (register.isPending) return;
    const { data, error } = readForm(event.currentTarget);
    setWrong(error?.issues.map(({ path }) => path.join('.')) ?? []);
    if (data) register.mutate(data);
  };
  const isWrong = (field: string) =>
    wrong.some((path) => path === field || path.startsWith(`${field}.`));

  return (
    <Page
      title={t('people:register.title')}
      actions={<Link to="/members">{t('people:list.all')}</Link>}
    >
      <p>{t('people:register.explanation')}</p>
      <form ref={form} className={styles.form} noValidate onSubmit={submit}>
        <PersonFields isWrong={isWrong} />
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
