import { useQuery } from '@tanstack/react-query';
import { UserAccount } from '@wbssms/shared/identity';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { command, request } from '../../api.ts';
import { Button } from '../../ui/button.tsx';
import { BackLink } from '../../ui/back-link.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { Page } from '../../ui/page.tsx';
import { Table } from '../../ui/table.tsx';
import { GrantForm } from './grant-form.tsx';
import { UserPerson } from './user-person.tsx';
import { UserProtection } from './user-protection.tsx';
import { useSession } from './session.ts';
import { useGrantTexts, useUserChange, userQuery } from './users.ts';
import styles from './users.module.css';

export function UserPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data: user, error, refetch } = useQuery(userQuery(id));

  return (
    <Page
      title={user?.username ?? t('identity:users.user')}
      actions={<BackLink to="/admin/users">{t('identity:users.all')}</BackLink>}
    >
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!user && !error && <p>{t('app:loading')}</p>}
      {user && <User user={user} />}
    </Page>
  );
}

function User({ user }: { user: UserAccount }) {
  const { t } = useTranslation();
  const texts = useGrantTexts();
  const isOwn = useSession().user.id === user.id;
  const [done, setDone] = useState<string>();
  const [grantsMade, setGrantsMade] = useState(0);
  const path = `/users/${user.id}`;

  const setActive = useUserChange((active: boolean) =>
    request(UserAccount, 'PATCH', path, { active }),
  );
  const withdraw = useUserChange((grantId: string) =>
    command('DELETE', `${path}/grants/${grantId}`),
  );
  const unlock = useUserChange(() => request(UserAccount, 'POST', `${path}/unlock`));
  const error = setActive.error ?? withdraw.error ?? unlock.error;
  /** Clears what the last action said, so that only the newest result is on the page. */
  const begin = () => {
    setDone(undefined);
    setActive.reset();
    withdraw.reset();
    unlock.reset();
  };

  return (
    <>
      <Notice>{done}</Notice>
      {error && <Failure error={error} />}
      <section className={styles.form}>
        <p>{t(standingOf(user))}</p>
        {user.locked && !isOwn && (
          <Button
            busy={unlock.isPending}
            onClick={() => {
              begin();
              unlock.mutate(undefined, {
                onSuccess: () => setDone(t('identity:users.unlocked')),
              });
            }}
          >
            {t('identity:users.unlock')}
          </Button>
        )}
        <Button
          busy={setActive.isPending}
          onClick={() => {
            begin();
            setActive.mutate(!user.active, {
              onSuccess: ({ active }) =>
                setDone(t(active ? 'identity:users.activated' : 'identity:users.deactivated')),
            });
          }}
        >
          {t(user.active ? 'identity:users.deactivate' : 'identity:users.activate')}
        </Button>
      </section>

      <section className={styles.section} aria-label={t('identity:userPerson.title')}>
        <h2>{t('identity:userPerson.title')}</h2>
        <UserPerson user={user} onBegin={begin} onDone={setDone} />
      </section>

      <section className={styles.section}>
        <h2>{t('identity:userProtection.title')}</h2>
        <UserProtection user={user} onBegin={begin} onDone={setDone} />
      </section>

      <section className={styles.section}>
        <h2>{t('identity:grants.title')}</h2>
        {user.grants.length === 0 ? (
          <p>{t('identity:grants.none')}</p>
        ) : (
          <Table
            name={t('identity:grants.title')}
            stacked
            rows={user.grants}
            rowKey={(grant) => grant.id}
            columns={[
              { label: t('identity:grants.role'), cell: texts.role },
              { label: t('identity:grants.scope'), cell: texts.scope },
              { label: t('identity:grants.time'), cell: texts.time },
              {
                label: t('identity:grants.change'),
                cell: (grant) => (
                  <Button
                    aria-label={t('identity:grants.withdrawRole', { role: texts.role(grant) })}
                    busy={withdraw.isPending}
                    onClick={() => {
                      begin();
                      withdraw.mutate(grant.id, {
                        onSuccess: () => setDone(t('identity:grants.withdrawn')),
                      });
                    }}
                  >
                    {t('identity:grants.withdraw')}
                  </Button>
                ),
              },
            ]}
          />
        )}
      </section>

      <section className={styles.section}>
        <h2>{t('identity:grantForm.title')}</h2>
        <GrantForm
          // A new form, and so an empty one, after each role.
          key={grantsMade}
          userId={user.id}
          onBegin={begin}
          onGranted={() => {
            setDone(t('identity:grantForm.done'));
            setGrantsMade((count) => count + 1);
          }}
        />
      </section>
    </>
  );
}

function standingOf({ active, locked }: UserAccount) {
  if (!active) return 'identity:users.inactiveLong';
  return locked ? 'identity:users.lockedLong' : 'identity:users.activeLong';
}
