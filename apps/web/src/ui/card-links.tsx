import { Link } from 'react-router';
import styles from './card-links.module.css';
import { Icon, type IconName } from './icon.tsx';

interface Props {
  /** The level that follows the heading above them. */
  heading: 'h2' | 'h3';
  links: readonly {
    to: string;
    title: string;
    /** What the user finds or can do there. */
    about: string;
    icon: IconName;
  }[];
}

/** Leads to a few pages, each with a sentence about it. The whole card can be pressed. */
export function CardLinks({ heading: Heading, links }: Props) {
  return (
    <ul className={styles.cards}>
      {links.map(({ to, title, about, icon }) => (
        <li key={to} className={styles.card}>
          <span className={styles.icon}>
            <Icon name={icon} />
          </span>
          <Heading>
            <Link to={to}>{title}</Link>
          </Heading>
          <p>{about}</p>
        </li>
      ))}
    </ul>
  );
}
