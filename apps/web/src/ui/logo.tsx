import logo from '../../../../packages/shared/assets/logo.jpg';
import styles from './logo.module.css';

interface Props {
  /** The width. The height follows it. */
  size: string;
  /** Leave out where the school's name stands next to the logo. */
  alt?: string;
}

export function Logo({ size, alt = '' }: Props) {
  return <img src={logo} alt={alt} className={styles.logo} style={{ width: size }} />;
}
