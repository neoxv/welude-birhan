import { NewPassword, type NewUser, UserAccount, Username } from '@wbssms/shared/identity';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { request } from '../../api.ts';
import { Button } from '../../ui/button.tsx';
import { BackLink } from '../../ui/back-link.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Page } from '../../ui/page.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { useUserChange } from './users.ts';
import styles from './users.module.css';

export function NewUserPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const username = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const [wrong, setWrong] = useState({ username: false, password: false });
  const create = useUserChange((user: NewUser) => request(UserAccount, 'POST', '/users', user));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (create.isPending) return;
    const name = Username.safeParse(username.current?.value);
    const secret = NewPassword.safeParse(password.current?.value);
    setWrong({ username: !name.success, password: !secret.success });
    if (!name.success) username.current?.focus();
    else if (!secret.success) password.current?.focus();
    else {
      create.mutate(
        { username: name.data, password: secret.data },
        { onSuccess: ({ id }) => void navigate(`/admin/users/${id}`) },
      );
    }
  };

  return (
    <Page
      title={t('identity:newUser.title')}
      actions={<BackLink to="/admin/users">{t('identity:users.all')}</BackLink>}
    >
      <form className={styles.form} noValidate onSubmit={submit}>
        {create.error && <Failure error={create.error} />}
        <TextField
          ref={username}
          label={t('identity:users.username')}
          name="username"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          hint={t('identity:newUser.usernameHint')}
          error={wrong.username ? t('identity:newUser.usernameWrong') : undefined}
        />
        <TextField
          ref={password}
          label={t('identity:newUser.password')}
          name="password"
          type="password"
          autoComplete="new-password"
          error={wrong.password ? t('identity:newUser.passwordWrong') : undefined}
        />
        <Button type="submit" look="main" busy={create.isPending}>
          {t('identity:newUser.submit')}
        </Button>
      </form>
    </Page>
  );
}
