import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CurrentSession, type SignInRequest } from '@wbssms/shared/identity';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type Location, Navigate, useLocation } from 'react-router';
import { request } from '../../api.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Logo } from '../../ui/logo.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { sessionKey, sessionQuery } from './session.ts';
import styles from './sign-in-page.module.css';

export function SignInPage() {
  const { t } = useTranslation();
  const { state } = useLocation() as { state: { from?: Location } | null };
  const { data: session } = useQuery(sessionQuery);
  const queryClient = useQueryClient();
  const username = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const [missing, setMissing] = useState({ username: false, password: false });

  const signIn = useMutation({
    mutationFn: (credentials: SignInRequest) =>
      request(CurrentSession, 'POST', '/session', credentials),
    onSuccess: (session) => queryClient.setQueryData(sessionKey, session),
    onError: () => {
      if (!password.current) return;
      password.current.value = '';
      password.current.focus();
    },
  });

  if (session) return <Navigate to={state?.from ?? '/'} replace />;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (signIn.isPending) return;
    const credentials = {
      username: username.current?.value.trim() ?? '',
      password: password.current?.value ?? '',
    };
    setMissing({ username: !credentials.username, password: !credentials.password });
    if (!credentials.username) username.current?.focus();
    else if (!credentials.password) password.current?.focus();
    else signIn.mutate(credentials);
  };

  return (
    <div className={styles.screen}>
      <title>{t('app:pageTitle', { page: t('identity:signIn.title') })}</title>
      <header className={styles.school}>
        <Logo size="var(--logo-size)" />
        <div>
          <p className={styles.name}>{t('app:school')}</p>
          <p>{t('app:sundaySchool')}</p>
        </div>
      </header>
      <main className={styles.main}>
        <form className={styles.form} noValidate onSubmit={submit}>
          <h1>{t('identity:signIn.title')}</h1>
          {signIn.error && <Failure error={signIn.error} />}
          <TextField
            ref={username}
            label={t('identity:signIn.username')}
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            error={missing.username ? t('identity:signIn.usernameMissing') : undefined}
          />
          <TextField
            ref={password}
            label={t('identity:signIn.password')}
            name="password"
            type="password"
            autoComplete="current-password"
            error={missing.password ? t('identity:signIn.passwordMissing') : undefined}
          />
          <Button type="submit" look="main" busy={signIn.isPending}>
            {t('identity:signIn.submit')}
          </Button>
          <p className={styles.help}>{t('identity:signIn.help')}</p>
        </form>
      </main>
    </div>
  );
}
