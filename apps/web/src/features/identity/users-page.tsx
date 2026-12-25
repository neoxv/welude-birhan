import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Badge } from '../../ui/badge.tsx';
import { ButtonLink } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Icon } from '../../ui/icon.tsx';
import { Page } from '../../ui/page.tsx';
import { Table } from '../../ui/table.tsx';
import { useGrantTexts, usersQuery } from './users.ts';

export function UsersPage() {
  const { t, i18n } = useTranslation();
  const { data, error, refetch } = useQuery(usersQuery);
  const texts = useGrantTexts();
  const list = new Intl.ListFormat(i18n.language, { type: 'unit' });

  return (
    <Page
      title={t('identity:users.title')}
      actions={
        <ButtonLink look="main" to="/admin/users/new">
          <Icon name="add" />
          {t('identity:users.add')}
        </ButtonLink>
      }
    >
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!data && !error && <p>{t('app:loading')}</p>}
      {data && (
        <Table
          name={t('identity:users.title')}
          stacked
          rows={data.items}
          rowKey={({ id }) => id}
          columns={[
            {
              label: t('identity:users.username'),
              cell: ({ id, username }) => <Link to={`/admin/users/${id}`}>{username}</Link>,
            },
            {
              label: t('identity:grants.title'),
              cell: ({ grants }) =>
                grants.length > 0
                  ? list.format([...new Set(grants.map(texts.role))])
                  : t('identity:users.noRoles'),
            },
            {
              label: t('identity:users.status'),
              cell: ({ active, locked }) => {
                if (!active) return <Badge>{t('identity:users.inactive')}</Badge>;
                if (locked) return <Badge tone="notable">{t('identity:users.locked')}</Badge>;
                return <Badge tone="good">{t('identity:users.active')}</Badge>;
              },
            },
          ]}
        />
      )}
    </Page>
  );
}
