import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CurrentSession, type SignInRequest } from '@wbssms/shared/identity';
import type { Language } from '@wbssms/shared/preferences';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type Location, Navigate, useLocation } from 'react-router';
import { ApiFailure, request } from '../../api.ts';
import { Button } from '../../ui/button.tsx';
import { CheckField } from '../../ui/check-field.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { LanguageChoice } from './language-choice.tsx';
import { savePreferences } from './preference-switches.tsx';
import { SchoolScreen } from './school-screen.tsx';
import styles from './school-screen.module.css';
import { isSignedIn, sessionKey, sessionQuery } from './session.ts';

/** Asks for the username and password and, if the user has two-step sign-in, then for a code. */
export function SignInPage() {
  const { t, i18n } = useTranslation();
  const { state } = useLocation() as { state: { from?: Location } | null };
  const { data: session } = useQuery(sessionQuery);
  const queryClient = useQueryClient();
  const [chosenLanguage, setChosenLanguage] = useState<Language>();
  /** The username and password that were right, but need a code as well. */
  const [accepted, setAccepted] = useState<SignInRequest>();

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
    onError: (error, credentials) => {
      if (!(error instanceof ApiFailure)) return;
      if (error.code === 'identity.code_required') setAccepted(credentials);
      // The account has locked meanwhile, or its password was changed.
      if (error.code === 'identity.invalid_credentials') setAccepted(undefined);
    },
  });

  if (isSignedIn(session)) return <Navigate to={state?.from ?? '/'} replace />;

  const needsCode =
    signIn.error instanceof ApiFailure && signIn.error.code === 'identity.code_required';
  const error = needsCode ? null : signIn.error;
  return (
    <SchoolScreen title={t(accepted ? 'identity:signInCode.title' : 'identity:signIn.title')}>
      <div className={styles.form}>
        <LanguageChoice
          value={i18n.language as Language}
          onChange={(language) => {
            setChosenLanguage(language);
            void i18n.changeLanguage(language);
          }}
        />
        {accepted ? (
          <CodeForm
            username={accepted.username}
            error={error}
            busy={signIn.isPending}
            onSubmit={(code) => signIn.mutate({ ...accepted, code })}
            onBack={() => {
              signIn.reset();
              setAccepted(undefined);
            }}
          />
        ) : (
          <PasswordForm
            wasIdle={session === 'idle'}
            error={error}
            busy={signIn.isPending}
            onSubmit={signIn.mutate}
          />
        )}
      </div>
    </SchoolScreen>
  );
}

interface FormProps<T> {
  error: Error | null;
  busy: boolean;
  onSubmit: (typed: T) => void;
}

function PasswordForm({
  wasIdle,
  error,
  busy,
  onSubmit,
}: FormProps<SignInRequest> & { wasIdle: boolean }) {
  const { t } = useTranslation();
  const username = useRef<HTMLInputElement>(null);
  const password = useRetypedField(error);
  const [missing, setMissing] = useState({ username: false, password: false });
  const [isShown, setIsShown] = useState(false);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const credentials = {
      username: username.current?.value.trim() ?? '',
      password: password.current?.value ?? '',
    };
    setMissing({ username: !credentials.username, password: !credentials.password });
    if (!credentials.username) username.current?.focus();
    else if (!credentials.password) password.current?.focus();
    else onSubmit(credentials);
  };

  return (
    <form className={styles.form} noValidate onSubmit={submit}>
      <h1>{t('identity:signIn.title')}</h1>
      <Notice>{wasIdle && !error ? t('identity:signIn.idle') : undefined}</Notice>
      {error && <Failure error={error} />}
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
        type={isShown ? 'text' : 'password'}
        autoCapitalize="none"
        spellCheck={false}
        autoComplete="current-password"
        error={missing.password ? t('identity:signIn.passwordMissing') : undefined}
      />
      <CheckField
        label={t('identity:signIn.show')}
        checked={isShown}
        onChange={(event) => setIsShown(event.target.checked)}
      />
      <Button type="submit" look="main" busy={busy}>
        {t('identity:signIn.submit')}
      </Button>
      <p className={styles.help}>{t('identity:signIn.help')}</p>
    </form>
  );
}

function CodeForm({
  username,
  error,
  busy,
  onSubmit,
  onBack,
}: FormProps<string> & { username: string; onBack: () => void }) {
  const { t } = useTranslation();
  const code = useRetypedField(error);
  const [isMissing, setMissing] = useState(false);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const typed = code.current?.value.trim() ?? '';
    setMissing(!typed);
    if (typed) onSubmit(typed);
    else code.current?.focus();
  };

  return (
    <form className={styles.form} noValidate onSubmit={submit}>
      <h1>{t('identity:signInCode.title')}</h1>
      <p>{t('identity:signInCode.explanation', { username })}</p>
      {error && <Failure error={error} />}
      <TextField
        ref={code}
        autoFocus
        label={t('identity:signInCode.code')}
        name="code"
        autoComplete="one-time-code"
        autoCapitalize="characters"
        spellCheck={false}
        hint={t('identity:signInCode.hint')}
        error={isMissing ? t('identity:signInCode.missing') : undefined}
      />
      <Button type="submit" look="main" busy={busy}>
        {t('identity:signIn.submit')}
      </Button>
      <Button onClick={onBack}>{t('identity:signInCode.back')}</Button>
      <p className={styles.help}>{t('identity:signInCode.help')}</p>
    </form>
  );
}

/** A reference for the field that has to be typed again after a refusal. */
function useRetypedField(error: Error | null) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!error || !field.current) return;
    field.current.value = '';
    field.current.focus();
  }, [error]);
  return field;
}
