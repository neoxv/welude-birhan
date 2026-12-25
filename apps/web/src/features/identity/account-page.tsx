import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  NewPassword,
  type PasswordChange,
  RecoveryCodes as Codes,
  type TwoStepState,
} from '@wbssms/shared/identity';
import { type FormEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { command, request } from '../../api.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { Page } from '../../ui/page.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { RecoveryCodes } from './recovery-codes.tsx';
import { twoStepQuery } from './session.ts';
import styles from './two-step.module.css';
import { TwoStepSetup } from './two-step-setup.tsx';

/** What every user can do with their own account. */
export function AccountPage() {
  const { t } = useTranslation();
  const { data: twoStep, error, refetch } = useQuery(twoStepQuery);
  return (
    <Page title={t('identity:account.title')}>
      <ChangePassword />
      <section className={styles.panel}>
        <h2>{t('identity:twoStep.title')}</h2>
        {error && <Failure error={error} onRetry={() => void refetch()} />}
        {!twoStep && !error && <p>{t('app:loading')}</p>}
        {twoStep && <TwoStep state={twoStep} />}
      </section>
    </Page>
  );
}

function ChangePassword() {
  const { t } = useTranslation();
  const [wrong, setWrong] = useState({ current: false, next: false });
  const form = useRef<HTMLFormElement>(null);
  const current = useRef<HTMLInputElement>(null);
  const next = useRef<HTMLInputElement>(null);
  const change = useMutation({
    mutationFn: (passwords: PasswordChange) => command('PUT', '/password', passwords),
    onSuccess: () => form.current?.reset(),
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (change.isPending) return;
    const currentPassword = current.current?.value ?? '';
    const newPassword = NewPassword.safeParse(next.current?.value);
    setWrong({ current: !currentPassword, next: !newPassword.success });
    if (!currentPassword) current.current?.focus();
    else if (!newPassword.success) next.current?.focus();
    else change.mutate({ currentPassword, newPassword: newPassword.data });
  };

  return (
    <section className={styles.panel}>
      <h2>{t('identity:passwordChange.title')}</h2>
      <Notice>{change.isSuccess ? t('identity:passwordChange.done') : undefined}</Notice>
      <form ref={form} className={styles.part} noValidate onSubmit={submit}>
        {change.error && <Failure error={change.error} />}
        <TextField
          ref={current}
          label={t('identity:passwordChange.current')}
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          error={wrong.current ? t('identity:passwordChange.currentMissing') : undefined}
        />
        <TextField
          ref={next}
          label={t('identity:passwordChange.new')}
          name="newPassword"
          type="password"
          autoComplete="new-password"
          hint={t('identity:passwordChange.newHint')}
          error={wrong.next ? t('identity:newUser.passwordWrong') : undefined}
        />
        <Button type="submit" busy={change.isPending}>
          {t('identity:passwordChange.submit')}
        </Button>
      </form>
    </section>
  );
}

function TwoStep({ state }: { state: TwoStepState }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [doing, setDoing] = useState<'renew' | 'turnOff'>();
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>();
  const [isTurnedOff, setTurnedOff] = useState(false);
  const readAgain = () => queryClient.invalidateQueries({ queryKey: twoStepQuery.queryKey });

  if (recoveryCodes) {
    return (
      <RecoveryCodes
        codes={recoveryCodes}
        onKept={() => {
          setRecoveryCodes(undefined);
          setDoing(undefined);
          void readAgain();
        }}
      />
    );
  }
  if (!state.on) {
    return (
      <>
        <Notice>{isTurnedOff ? t('identity:twoStep.turnedOff') : undefined}</Notice>
        <p>{t('identity:twoStep.explanation')}</p>
        <p>{t('identity:twoStep.off')}</p>
        <TwoStepSetup begin={t('identity:twoStep.setUp')} onTurnedOn={setRecoveryCodes} />
      </>
    );
  }
  return (
    <>
      <p>
        {t('identity:twoStep.on')}{' '}
        {t('identity:twoStep.codesLeft', { count: state.recoveryCodesLeft })}
      </p>
      {state.required && <p>{t('identity:twoStep.required')}</p>}
      {doing ? (
        <WithPassword
          submit={t(`identity:twoStep.${doing === 'renew' ? 'renewCodes' : 'turnOff'}`)}
          work={async (password) => {
            if (doing === 'turnOff') return command('DELETE', '/two-step', { password });
            const codes = await request(Codes, 'POST', '/two-step/recovery-codes', { password });
            setRecoveryCodes(codes.recoveryCodes);
          }}
          onDone={() => {
            if (doing === 'renew') return;
            setTurnedOff(true);
            setDoing(undefined);
            void readAgain();
          }}
          onCancel={() => setDoing(undefined)}
        />
      ) : (
        <>
          <div className={styles.actions}>
            <Button onClick={() => setDoing('renew')}>{t('identity:twoStep.renewCodes')}</Button>
            {!state.required && (
              <Button onClick={() => setDoing('turnOff')}>{t('identity:twoStep.turnOff')}</Button>
            )}
          </div>
          <TwoStepSetup begin={t('identity:twoStep.setUpAgain')} onTurnedOn={setRecoveryCodes} />
        </>
      )}
    </>
  );
}

interface WithPasswordProps {
  submit: string;
  work: (password: string) => Promise<void>;
  onDone: () => void;
  onCancel: () => void;
}

/** Asks for the password again before something that whoever finds the computer must not do. */
function WithPassword({ submit, work, onDone, onCancel }: WithPasswordProps) {
  const { t } = useTranslation();
  const [isMissing, setMissing] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const run = useMutation({ mutationFn: work, onSuccess: onDone });
  return (
    <form
      className={styles.part}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (run.isPending) return;
        const password = field.current?.value ?? '';
        setMissing(!password);
        if (password) run.mutate(password);
        else field.current?.focus();
      }}
    >
      {run.error && <Failure error={run.error} />}
      <TextField
        ref={field}
        autoFocus
        label={t('identity:twoStep.password')}
        name="password"
        type="password"
        autoComplete="current-password"
        error={isMissing ? t('identity:signIn.passwordMissing') : undefined}
      />
      <div className={styles.actions}>
        <Button type="submit" busy={run.isPending}>
          {submit}
        </Button>
        <Button onClick={onCancel}>{t('identity:twoStep.cancel')}</Button>
      </div>
    </form>
  );
}
