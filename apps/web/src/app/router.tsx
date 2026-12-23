import { createBrowserRouter } from 'react-router';
import { publicRoutes, routes } from './features.ts';
import { NotFoundPage } from './not-found-page.tsx';
import { SignedIn } from './signed-in.tsx';

export const router = createBrowserRouter([
  ...publicRoutes,
  { element: <SignedIn />, children: [...routes, { path: '*', element: <NotFoundPage /> }] },
]);
