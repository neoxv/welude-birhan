import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, Outlet, useLocation, useMatches } from 'react-router';
import { Button } from '../ui/button.tsx';
import { Logo } from '../ui/logo.tsx';
import { Account } from './account.tsx';
import { useAccess } from '../features/identity/session.ts';
import type { PageHandle } from './feature.ts';
import { navigationFor } from './features.ts';
import styles from './shell.module.css';

/**
 * The frame around the pages of a signed-in user: the school's bar, the menu and the page. A page for
 * the full screen gets no frame.
 */
export function Shell() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navigation = navigationFor(useAccess());
  // Remembering where the menu was opened closes it by itself when the user goes somewhere.
  const [menuOpenAt, setMenuOpenAt] = useState<string>();
  const isMenuOpen = menuOpenAt === pathname;

  if (useMatches().some(({ handle }) => (handle as PageHandle | undefined)?.isFullScreen)) {
    return (
      <main id="main">
        <Outlet />
      </main>
    );
  }

  return (
    <div className={styles.shell}>
      <a className={styles.skip} href="#main">
        {t('app:skipToContent')}
      </a>
      <header className={styles.bar}>
        <Link to="/" className={styles.school}>
          <Logo size="2.5rem" />
          <span>{t('app:school')}</span>
        </Link>
        <div className={styles.account}>
          <Account look="onGreen" />
        </div>
        <div className={styles.menuButton}>
          <Button
            look="onGreen"
            aria-expanded={isMenuOpen}
            aria-controls="menu"
            onClick={() => setMenuOpenAt(isMenuOpen ? undefined : pathname)}
          >
            {t('app:menu')}
          </Button>
        </div>
      </header>
      <nav
        id="menu"
        aria-label={t('app:menu')}
        className={isMenuOpen ? styles.menuOpen : styles.menu}
      >
        {navigation.map(({ group, items }) => (
          <section key={group}>
            {group !== 'home' && <h2 className={styles.group}>{t(`app:navigation.${group}`)}</h2>}
            <ul className={styles.items}>
              {items.map(({ to, label }) => (
                <li key={to}>
                  <NavLink to={to} end={to === '/'} className={styles.item}>
                    {t(label)}
                  </NavLink>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <div className={styles.accountInMenu}>
          <Account look="plain" />
        </div>
      </nav>
      <main id="main" className={styles.main} tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}
