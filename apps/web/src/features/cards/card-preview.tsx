import type { CardHolder } from '@wbssms/shared/cards';
import { fullName } from '@wbssms/shared/people';
import { useTranslation } from 'react-i18next';
import { Logo } from '../../ui/logo.tsx';
import styles from './cards.module.css';

interface Props {
  person: CardHolder;
  sectionName: string;
}

/** What a card says. The QR code itself is only on the printed card, never on a screen. */
export function CardPreview({ person, sectionName }: Props) {
  const { t } = useTranslation();
  return (
    <figure className={styles.preview}>
      <figcaption>{t('cards:preview.title')}</figcaption>
      <div className={styles.card}>
        <div className={styles.school}>
          <Logo size="2.5rem" />
          <strong>{t('app:school')}</strong>
        </div>
        <div className={styles.says}>
          <strong>{fullName(person)}</strong>
          <span>{sectionName}</span>
          <strong className={styles.number}>{person.memberNumber ?? t('people:learner')}</strong>
        </div>
        <div className={styles.code}>{t('cards:preview.code')}</div>
      </div>
    </figure>
  );
}
