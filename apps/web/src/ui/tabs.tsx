import { useLayoutEffect, useRef } from 'react';
import { Link } from 'react-router';
import styles from './tabs.module.css';

interface Props {
  /** What the tabs lead to, for people who do not see them. */
  name: string;
  tabs: readonly { to: string; label: string; isOpen: boolean }[];
}

/** Leads to the parts of a page, each of which has an address of its own. */
export function Tabs({ name, tabs }: Props) {
  const nav = useRef<HTMLElement>(null);
  const openTo = tabs.find(({ isOpen }) => isOpen)?.to;
  // Where they do not all fit, the open one would otherwise often be out of sight. Only the row of
  // tabs moves: `scrollIntoView` would move the page as well.
  useLayoutEffect(() => {
    const row = nav.current;
    const open = row?.querySelector<HTMLElement>('[aria-current]');
    if (row && open) row.scrollLeft = open.offsetLeft - (row.clientWidth - open.offsetWidth) / 2;
  }, [openTo]);
  return (
    <nav ref={nav} aria-label={name} className={styles.tabs}>
      {tabs.map(({ to, label, isOpen }) => (
        <Link key={to} to={to} aria-current={isOpen ? 'page' : undefined}>
          {label}
        </Link>
      ))}
    </nav>
  );
}
