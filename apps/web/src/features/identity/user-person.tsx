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
import { PartForm } from '../../ui/part-form.tsx';
import { PersonSearch } from '../people/person-search.tsx';
import { useSession } from './session.ts';
import { useUserChange } from './users.ts';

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
      {!isOwn && user.person && (
        <div>
          {link.error && <Failure error={link.error} />}
          <Button busy={link.isPending} onClick={() => change(null)}>
            {t('identity:userPerson.unlink')}
          </Button>
        </div>
      )}
      {!isOwn && !user.person && (
        <PartForm
          title={t('identity:userPerson.choose')}
          submit={t('identity:userPerson.link')}
          busy={link.isPending}
          error={link.error}
          form={form}
          onSubmit={(current) => {
            const chosen = check(Chosen, readInputs(current, {}));
            if (chosen) change(chosen.personId);
          }}
        >
          <PersonSearch
            name="personId"
            path="/linkable-people/search"
            answer={LinkablePeople}
            isWrong={isWrong('personId')}
          />
        </PartForm>
      )}
    </>
  );
}
