import { Link } from 'react-router';
import styles from './tabs.module.css';

interface Props {
  /** What the tabs lead to, for people who do not see them. */
  name: string;
  tabs: readonly { to: string; label: string; isOpen: boolean }[];
}

/** Leads to the parts of a page, each of which has an address of its own. */
export function Tabs({ name, tabs }: Props) {
  return (
    <nav aria-label={name} className={styles.tabs}>
      {tabs.map(({ to, label, isOpen }) => (
        <Link key={to} to={to} aria-current={isOpen ? 'page' : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  );
}
