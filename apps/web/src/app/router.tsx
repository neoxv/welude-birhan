import { createBrowserRouter, type RouteObject } from 'react-router';
import type { PageRoute } from './feature.ts';
import { pages, publicRoutes } from './features.ts';
import { NotFoundPage } from './not-found-page.tsx';
import { Permitted } from './permitted.tsx';
import { SignedIn } from './signed-in.tsx';

function guarded({ needs, needsInSection, ...route }: PageRoute): RouteObject {
  if (!needs && !needsInSection) return route;
  return {
    element: <Permitted {...{ needs, needsInSection }} />,
    children: [route as RouteObject],
  };
}

export const router = createBrowserRouter([
  ...publicRoutes,
  {
    element: <SignedIn />,
    children: [...pages.map(guarded), { path: '*', element: <NotFoundPage /> }],
  },
]);
