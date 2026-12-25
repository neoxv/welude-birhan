import type { Feature } from '../../app/feature.ts';
import { AccountPage } from './account-page.tsx';
import { NewUserPage } from './new-user-page.tsx';
import { SignInPage } from './sign-in-page.tsx';
import { UserPage } from './user-page.tsx';
import { UsersPage } from './users-page.tsx';

export default {
  publicRoutes: [{ path: '/login', element: <SignInPage /> }],
  routes: [
    { path: '/account', element: <AccountPage /> },
    { path: '/admin/users', element: <UsersPage />, needs: ['users.manage'] },
    { path: '/admin/users/new', element: <NewUserPage />, needs: ['users.manage'] },
    { path: '/admin/users/:id', element: <UserPage />, needs: ['users.manage'] },
  ],
  navigation: [
    {
      group: 'administration',
      order: 10,
      to: '/admin/users',
      label: 'identity:users.title',
      icon: 'user',
    },
  ],
  shortcuts: [
    {
      order: 70,
      to: '/admin/users',
      title: 'home:shortcuts.accounts.title',
      about: 'home:shortcuts.accounts.about',
      icon: 'user',
    },
  ],
} satisfies Feature;
