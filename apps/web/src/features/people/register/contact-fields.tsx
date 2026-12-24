import { useTranslation } from 'react-i18next';
import { Foldable } from '../../../ui/foldable.tsx';
import { TextField } from '../../../ui/text-field.tsx';
import type { PartProps } from './draft.ts';
import styles from './register.module.css';

/** One phone, and below it everything about reaching the person that can wait. */
export function ContactFields({ isWrong }: PartProps) {
  const { t } = useTranslation();
  const phone = (label: string, name: string, hint?: string) => (
    <TextField
      label={label}
      name={name}
      type="tel"
      autoComplete="off"
      hint={hint}
      error={isWrong(name) ? t('people:form.phoneWrong') : undefined}
    />
  );
  const address = (field: 'subCity' | 'woreda' | 'kebele' | 'houseNumber' | 'landmark') => (
    <TextField
      label={t(`people:fields.${field}`)}
      name={`contact.address.${field}`}
      autoComplete="off"
      error={isWrong(`contact.address.${field}`) ? t('people:form.textWrong') : undefined}
    />
  );

  return (
    <>
      <div className={styles.part}>
        {phone(t('people:form.phone'), 'contact.phones.0', t('people:form.phoneHint'))}
      </div>
      <Foldable title={t('people:form.contact')}>
        <div className={styles.part}>
          {phone(t('people:form.otherPhone'), 'contact.phones.1')}
          <div className={styles.fields}>
            {address('subCity')}
            {address('woreda')}
            {address('kebele')}
            {address('houseNumber')}
            {address('landmark')}
          </div>
          <div className={styles.fields}>
            <TextField
              label={t('people:fields.emergencyName')}
              name="contact.emergencyContact.name"
              autoComplete="off"
              error={
                isWrong('contact.emergencyContact.name') ? t('people:form.nameWrong') : undefined
              }
            />
            {phone(t('people:fields.emergencyPhone'), 'contact.emergencyContact.phone')}
          </div>
        </div>
      </Foldable>
    </>
  );
}
