import { useTranslation } from 'react-i18next';
import { Foldable } from '../../../ui/foldable.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import type { PartProps } from './draft.ts';
import styles from './register.module.css';

/** Baptism and birth, which can wait. */
export function OriginFields({ isWrong }: PartProps) {
  const { t } = useTranslation();
  return (
    <Foldable title={t('people:form.origin')}>
      <div className={styles.part}>
        <div className={styles.fields}>
          <TextField
            label={t('people:fields.baptismalName')}
            name="personal.baptismalName"
            autoComplete="off"
            error={isWrong('personal.baptismalName') ? t('people:form.nameWrong') : undefined}
          />
          <TextField
            label={t('people:fields.placeOfBirth')}
            name="personal.placeOfBirth"
            autoComplete="off"
            error={isWrong('personal.placeOfBirth') ? t('people:form.textWrong') : undefined}
          />
        </div>
      </div>
    </Foldable>
  );
}
