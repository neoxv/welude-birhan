import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CurrentSession, type SignInRequest } from '@wbssms/shared/identity';
import type { Language } from '@wbssms/shared/preferences';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type Location, Navigate, useLocation } from 'react-router';
import { request } from '../../api.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Logo } from '../../ui/logo.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { LanguageChoice } from './language-choice.tsx';
import { savePreferences } from './preference-switches.tsx';
import { sessionKey, sessionQuery } from './session.ts';
import styles from './sign-in-page.module.css';

export function SignInPage() {
  const { t, i18n } = useTranslation();
  const { state } = useLocation() as { state: { from?: Location } | null };
  const { data: session } = useQuery(sessionQuery);
  const queryClient = useQueryClient();
  const username = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const [chosenLanguage, setChosenLanguage] = useState<Language>();
  const [missing, setMissing] = useState({ username: false, password: false });

  const signIn = useMutation({
    mutationFn: async (credentials: SignInRequest) => {
      const session = await request(CurrentSession, 'POST', '/session', credentials);
      if (!chosenLanguage) return session;
      // The user is signed in now, so failing to save the language must not look like a refusal.
      const preferences = await savePreferences({ language: chosenLanguage }).catch(
        () => session.user.preferences,
      );
      return { ...session, user: { ...session.user, preferences } };
    },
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
          <LanguageChoice
            value={i18n.language as Language}
            onChange={(language) => {
              setChosenLanguage(language);
              void i18n.changeLanguage(language);
            }}
          />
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
