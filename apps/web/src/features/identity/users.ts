import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { type RoleGrant, UserAccount, UserAccounts } from '@wbssms/shared/identity';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { useDates } from '../../dates.ts';

const usersKey = ['users'];

export const usersQuery = queryOptions({
  queryKey: usersKey,
  queryFn: () => request(UserAccounts, 'GET', '/users'),
});

export const userQuery = (id: string) =>
  queryOptions({
    queryKey: [...usersKey, id],
    queryFn: () => request(UserAccount, 'GET', `/users/${encodeURIComponent(id)}`),
  });

/** A change to accounts, after which everything shown about them is read again. */
export function useUserChange<Input, Output>(change: (input: Input) => Promise<Output>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: usersKey }),
  });
}

/** Puts the parts of a grant into words. */
export function useGrantTexts() {
  const { t } = useTranslation();
  const { showDate } = useDates();
  return {
    role: ({ role }: RoleGrant) => t(`identity:roles.${role}`),
    scope: ({ sectionId }: RoleGrant) =>
      t(sectionId ? 'identity:grants.oneSection' : 'identity:grants.wholeSchool'),
    time: ({ startsOn, endsOn }: RoleGrant) =>
      endsOn
        ? t('identity:grants.fromTo', { from: showDate(startsOn), to: showDate(endsOn) })
        : t('identity:grants.from', { from: showDate(startsOn) }),
  };
}
