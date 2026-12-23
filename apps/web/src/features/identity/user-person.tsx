import { LinkablePeople, type PersonLink, UserAccount } from '@wbssms/shared/identity';
import { fullName } from '@wbssms/shared/people';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { z } from 'zod';
import { request } from '../../api.ts';
import { readInputs, useWrongFields } from '../../form.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { PersonSearch } from '../people/person-search.tsx';
import { useSession } from './session.ts';
import { useUserChange } from './users.ts';
import styles from './users.module.css';

const Chosen = z.object({ personId: z.uuid() });

interface Props {
  user: UserAccount;
  onBegin: () => void;
  onDone: (message: string) => void;
}

/** Who a user is in the register, so that nobody can record decisions about themselves. */
export function UserPerson({ user, onBegin, onDone }: Props) {
  const { t } = useTranslation();
  const isOwn = useSession().user.id === user.id;
  const form = useRef<HTMLFormElement>(null);
  const { isWrong, check } = useWrongFields(form);
  const link = useUserChange((body: PersonLink) =>
    request(UserAccount, 'PUT', `/users/${user.id}/person`, body),
  );
  const change = (personId: string | null) => {
    onBegin();
    link.mutate(
      { personId },
      {
        onSuccess: ({ person }) =>
          onDone(t(person ? 'identity:userPerson.linked' : 'identity:userPerson.unlinked')),
      },
    );
  };

  return (
    <>
      {user.person ? (
        <p>
          <Link to={`/members/${user.person.id}`}>{fullName(user.person)}</Link>{' '}
          {user.person.memberNumber}
        </p>
      ) : (
        <p>{t('identity:userPerson.none')}</p>
      )}
      <p>{t(isOwn ? 'identity:userPerson.own' : 'identity:userPerson.explanation')}</p>
      {link.error && <Failure error={link.error} />}
      {!isOwn && user.person && (
        <div>
          <Button busy={link.isPending} onClick={() => change(null)}>
            {t('identity:userPerson.unlink')}
          </Button>
        </div>
      )}
      {!isOwn && !user.person && (
        <form
          ref={form}
          className={styles.form}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const chosen = check(Chosen, readInputs(event.currentTarget, {}));
            if (chosen && !link.isPending) change(chosen.personId);
          }}
        >
          <PersonSearch
            name="personId"
            path="/linkable-people"
            answer={LinkablePeople}
            isWrong={isWrong('personId')}
          />
          <Button type="submit" look="main" busy={link.isPending}>
            {t('identity:userPerson.link')}
          </Button>
        </form>
      )}
    </>
  );
}
