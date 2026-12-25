import type { PersonProfile } from '@wbssms/shared/people';
import { useTranslation } from 'react-i18next';
import { Facts } from '../../../ui/facts.tsx';
import { Phone } from '../../../ui/phone.tsx';
import { PersonPart } from '../../editing/person-part.tsx';
import styles from '../people.module.css';
import { Recorded } from './recorded.tsx';

export function ContactTab({ person }: { person: PersonProfile }) {
  const { t } = useTranslation();
  const { contact } = person;
  if (!contact) return null;
  const { phones, address, emergencyContact } = contact;

  return (
    <PersonPart person={person} part="contact">
      <section className={styles.part}>
        <h2>{t('people:profile.reach')}</h2>
        <Facts
          framed
          facts={[
            [
              t('people:fields.phones'),
              <Recorded>
                {phones.length > 0 && phones.map((phone) => <Phone key={phone} number={phone} />)}
              </Recorded>,
            ],
            [t('people:fields.subCity'), <Recorded>{address.subCity}</Recorded>],
            [t('people:fields.woreda'), <Recorded>{address.woreda}</Recorded>],
            [t('people:fields.kebele'), <Recorded>{address.kebele}</Recorded>],
            [t('people:fields.houseNumber'), <Recorded>{address.houseNumber}</Recorded>],
            [t('people:fields.landmark'), <Recorded>{address.landmark}</Recorded>],
          ]}
        />
      </section>
      <section className={styles.part}>
        <h2>{t('people:profile.emergency')}</h2>
        <Facts
          framed
          facts={[
            [t('people:fields.emergencyName'), <Recorded>{emergencyContact?.name}</Recorded>],
            [
              t('people:fields.emergencyPhone'),
              <Recorded>{emergencyContact && <Phone number={emergencyContact.phone} />}</Recorded>,
            ],
          ]}
        />
      </section>
    </PersonPart>
  );
}
