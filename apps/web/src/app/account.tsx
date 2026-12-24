import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { PreferenceSwitches } from '../features/identity/preference-switches.tsx';
import { useSession } from '../features/identity/session.ts';
import { SignOutButton } from '../features/identity/sign-out-button.tsx';
import styles from './account.module.css';

/**
 * Who is signed in, and what they can do with their account. It stands in the bar on a computer and
 * in the menu on a phone, where the bar has no room for it.
 */
export function Account({ look }: { look: 'plain' | 'onGreen' }) {
  const { t } = useTranslation();
  const { user } = useSession();
  return (
    <>
      <PreferenceSwitches look={look} />
      <Link
        to="/account"
        className={styles[look]}
        aria-label={t('identity:account.link', { username: user.username })}
      >
        {user.username}
      </Link>
      <SignOutButton look={look} />
    </>
  );
}
