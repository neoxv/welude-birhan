import type { Feature } from '../../app/feature.ts';
import { NewUserPage } from './new-user-page.tsx';
import { SignInPage } from './sign-in-page.tsx';
import { UserPage } from './user-page.tsx';
import { UsersPage } from './users-page.tsx';

export default {
  publicRoutes: [{ path: '/login', element: <SignInPage /> }],
  routes: [
    { path: '/admin/users', element: <UsersPage />, needs: ['users.manage'] },
    { path: '/admin/users/new', element: <NewUserPage />, needs: ['users.manage'] },
    { path: '/admin/users/:id', element: <UserPage />, needs: ['users.manage'] },
  ],
  navigation: [
    { group: 'administration', order: 10, to: '/admin/users', label: 'identity:users.title' },
  ],
} satisfies Feature;
