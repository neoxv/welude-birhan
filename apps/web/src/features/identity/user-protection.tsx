import { NewPassword, type UserAccount } from '@wbssms/shared/identity';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { command } from '../../api.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { useSession } from './session.ts';
import { useUserChange } from './users.ts';
import styles from './users.module.css';

interface Props {
  user: UserAccount;
  onBegin: () => void;
  onDone: (message: string) => void;
}

/** Helps a user who forgot the password, or who lost the phone and the recovery codes. */
export function UserProtection({ user, onBegin, onDone }: Props) {
  const { t } = useTranslation();
  const isOwn = useSession().user.id === user.id;
  const [isWrong, setWrong] = useState(false);
  const password = useRef<HTMLInputElement>(null);
  const reset = useUserChange((password: string) =>
    command('PUT', `/users/${user.id}/password`, { password }),
  );
  const turnOff = useUserChange(() => command('DELETE', `/users/${user.id}/two-step`));

  if (isOwn) {
    return (
      <p>
        <Link to="/account">{t('identity:userProtection.own')}</Link>
      </p>
    );
  }

  const begin = () => {
    onBegin();
    reset.reset();
    turnOff.reset();
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (reset.isPending) return;
    const typed = NewPassword.safeParse(password.current?.value);
    setWrong(!typed.success);
    if (!typed.success) return password.current?.focus();
    begin();
    reset.mutate(typed.data, {
      onSuccess: () => {
        if (password.current) password.current.value = '';
        onDone(t('identity:userProtection.resetDone'));
      },
    });
  };

  return (
    <>
      <form className={styles.form} noValidate onSubmit={submit}>
        {reset.error && <Failure error={reset.error} />}
        <TextField
          ref={password}
          label={t('identity:userProtection.password')}
          name="password"
          type="password"
          autoComplete="new-password"
          hint={t('identity:userProtection.passwordHint')}
          error={isWrong ? t('identity:newUser.passwordWrong') : undefined}
        />
        <Button type="submit" busy={reset.isPending}>
          {t('identity:userProtection.reset')}
        </Button>
      </form>
      <div className={styles.form}>
        {turnOff.error && <Failure error={turnOff.error} />}
        <p>{t(`identity:userProtection.${user.twoStep ? 'twoStepOn' : 'twoStepOff'}`)}</p>
        {user.twoStep && (
          <Button
            busy={turnOff.isPending}
            onClick={() => {
              begin();
              turnOff.mutate(undefined, {
                onSuccess: () => onDone(t('identity:userProtection.turnedOff')),
              });
            }}
          >
            {t('identity:userProtection.turnOff')}
          </Button>
        )}
      </div>
    </>
  );
}
