import { useMutation } from '@tanstack/react-query';
import {
  RecoveryCodes as Codes,
  type TwoStepConfirmation,
  TwoStepSetup as Setup,
} from '@wbssms/shared/identity';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { QrCode } from './qr-code.tsx';
import styles from './two-step.module.css';

interface Props {
  /** Its text says what beginning does, such as setting it up on another phone. */
  begin: string;
  /** Called with recovery codes that the user has not seen yet. Show them. */
  onTurnedOn: (recoveryCodes: string[]) => void;
}

/** Connects an authenticator app: a button, then the QR code with a form that proves it works. */
export function TwoStepSetup({ begin, onTurnedOn }: Props) {
  const { t } = useTranslation();
  const [missing, setMissing] = useState({ password: false, code: false });
  const password = useRef<HTMLInputElement>(null);
  const code = useRef<HTMLInputElement>(null);
  const setup = useMutation({ mutationFn: () => request(Setup, 'POST', '/two-step/setup') });
  const turnOn = useMutation({
    mutationFn: (confirmation: TwoStepConfirmation) =>
      request(Codes, 'PUT', '/two-step', confirmation),
    onSuccess: ({ recoveryCodes }) => onTurnedOn(recoveryCodes),
  });

  if (!setup.data) {
    return (
      <div className={styles.part}>
        {setup.error && <Failure error={setup.error} />}
        <Button look="main" busy={setup.isPending} onClick={() => setup.mutate()}>
          {begin}
        </Button>
      </div>
    );
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (turnOn.isPending) return;
    const typed = {
      code: code.current?.value.trim() ?? '',
      password: password.current?.value ?? '',
    };
    setMissing({ code: !typed.code, password: !typed.password });
    if (!typed.code) code.current?.focus();
    else if (!typed.password) password.current?.focus();
    else turnOn.mutate(typed);
  };

  return (
    <form className={styles.part} noValidate onSubmit={submit}>
      <p>{t('identity:twoStepSetup.scan')}</p>
      <QrCode content={setup.data.uri} label={t('identity:twoStepSetup.qr')} />
      <p>
        {t('identity:twoStepSetup.type')}
        <br />
        <code className={styles.secret}>{setup.data.secret.replace(/(.{4})(?=.)/g, '$1 ')}</code>
      </p>
      {turnOn.error && <Failure error={turnOn.error} />}
      <TextField
        ref={code}
        label={t('identity:twoStepSetup.code')}
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        hint={t('identity:twoStepSetup.codeHint')}
        error={missing.code ? t('identity:signInCode.missing') : undefined}
      />
      <TextField
        ref={password}
        label={t('identity:twoStep.password')}
        name="password"
        type="password"
        autoComplete="current-password"
        error={missing.password ? t('identity:signIn.passwordMissing') : undefined}
      />
      <Button type="submit" look="main" busy={turnOn.isPending}>
        {t('identity:twoStepSetup.submit')}
      </Button>
    </form>
  );
}
