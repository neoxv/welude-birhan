import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PreferenceSwitches } from './preference-switches.tsx';
import { RecoveryCodes } from './recovery-codes.tsx';
import { SchoolScreen } from './school-screen.tsx';
import styles from './school-screen.module.css';
import { sessionQuery, useSession } from './session.ts';
import { SignOutButton } from './sign-out-button.tsx';
import { TwoStepSetup } from './two-step-setup.tsx';

/** Shows the application, but only after two-step sign-in is set up where a role demands it. */
export function TwoStepGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { mustSetUpTwoStep } = useSession();
  const queryClient = useQueryClient();
  // Kept here, because the session may be read again before the user has written them down.
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>();

  if (!mustSetUpTwoStep && !recoveryCodes) return children;

  const goOn = async () => {
    await queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey });
    setRecoveryCodes(undefined);
  };
  const title = t('identity:twoStepRequired.title');
  return (
    <SchoolScreen title={title}>
      <div className={styles.form}>
        <PreferenceSwitches look="plain" />
        <h1>{title}</h1>
        {recoveryCodes ? (
          <RecoveryCodes codes={recoveryCodes} onKept={() => void goOn()} />
        ) : (
          <>
            <p>{t('identity:twoStepRequired.explanation')}</p>
            <TwoStepSetup begin={t('identity:twoStep.setUp')} onTurnedOn={setRecoveryCodes} />
          </>
        )}
        <SignOutButton look="plain" />
      </div>
    </SchoolScreen>
  );
}
