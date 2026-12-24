import { useTranslation } from 'react-i18next';
import { Question } from '../../ui/question.tsx';

interface Props {
  /** Another object each time that it is asked. */
  asked: object;
  busy: boolean;
  onConfirm: () => void;
}

/** Asks whether a birth date is right that does not fit the Category. */
export function UnlikeCategory(props: Props) {
  const { t } = useTranslation();
  return (
    <Question
      title={t('editing:unlikeCategory.title')}
      confirm={t('editing:unlikeCategory.confirm')}
      {...props}
    >
      {t('editing:unlikeCategory.explanation')}
    </Question>
  );
}
