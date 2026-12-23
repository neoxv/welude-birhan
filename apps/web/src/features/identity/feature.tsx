import type { Feature } from '../../app/feature.ts';
import { SignInPage } from './sign-in-page.tsx';

export default {
  publicRoutes: [{ path: '/login', element: <SignInPage /> }],
} satisfies Feature;
