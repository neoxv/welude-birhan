import styles from './icon.module.css';

/** Drawn with lines on a square of 24. */
const drawings = {
  add: 'M12 5v14M5 12h14',
  back: 'M19 12H5m6-6-6 6 6 6',
  building: 'M4 21V8l8-5 8 5v13M2 21h20M9 21v-6h6v6M8 11h.01M12 11h.01M16 11h.01',
  calendar: 'M4 6h16v15H4zM4 11h16M8 3v5M16 3v5M9 16l2 2 4-4',
  card: 'M3 5h18v14H3zM7 15c0-3 5-3 5 0M9.5 8.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3M15 10h3M15 14h3',
  chart: 'M4 4v16h16M9 16v-4M13.5 16V7M18 16v-6',
  forward: 'M5 12h14m-6-6 6 6-6 6',
  history: 'M4 12a8 8 0 1 0 3-6.2L4 8M4 3v5h5M12 8v4l3 2',
  home: 'M3 11l9-7 9 7M6 9v11h12V9M10 20v-6h4v6',
  list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  number: 'M9 4 7 20M17 4l-2 16M4 9h16M4 15h16',
  pair: 'M9 9h11v11H9zM15 9V4H4v11h5',
  people:
    'M9 4.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7M2.5 20c0-7 13-7 13 0M16 5a3.2 3.2 0 0 1 0 6M18 14.5c2.3.8 3.5 2.7 3.5 5.5',
  program: 'M5 3h14v18H5zM9 8h6M9 12h6M9 16h3',
  sections: 'M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5',
  settings:
    'M4 7h9M17 7h3M4 17h3M11 17h9M15 5a2 2 0 1 1 0 4 2 2 0 0 1 0-4M9 15a2 2 0 1 1 0 4 2 2 0 0 1 0-4',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4',
  todo: 'M4 6l1.5 1.5L8 5M4 13l1.5 1.5L8 12M4 20l1.5 1.5L8 19M12 6h8M12 13h8M12 20h8',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 15v5h16v-5',
  user: 'M12 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8M4 21c0-8 16-8 16 0',
} as const;

export type IconName = keyof typeof drawings;

/** A small drawing beside words that say the same. Screen readers pass over it. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={drawings[name]} />
    </svg>
  );
}
