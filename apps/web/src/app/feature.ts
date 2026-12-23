import type { Permission } from '@wbssms/shared/access';
import type { RouteObject } from 'react-router';

/** The groups of the main menu, in order. Their names are at `app:navigation.<group>`. */
export const navigationGroups = [
  'home',
  'members',
  'attendance',
  'reports',
  'audit',
  'administration',
] as const;

/** A page inside the shell. */
export type PageRoute = RouteObject & {
  path: string;
  /**
   * Opens the page to users with one of these permissions for the whole school, for API routes with
   * `@Allow`. Others get the no-access page and no menu item. Leave out both this and
   * `needsInSection` only for pages that serve every user.
   */
  needs?: readonly Permission[];
  /** Also opens it to users with one of these in some Sections only, for `@AllowInSection`. */
  needsInSection?: readonly Permission[];
};

export interface NavigationItem {
  group: (typeof navigationGroups)[number];
  /** Position within the group. Leave gaps of ten so that others can go in between. */
  order: number;
  /** The path of one of the feature's routes. The item is shown to whoever may open it. */
  to: string;
  /** A translation key such as `home:title`. */
  label: string;
}

/**
 * What a folder in `features/` adds to the application. Its `feature.tsx` exports one as default and
 * is found by itself, so no shared list of routes or menu items has to be edited.
 */
export interface Feature {
  /** Shown inside the shell, to signed-in users only. */
  routes?: PageRoute[];
  /** Shown on their own page, without signing in. */
  publicRoutes?: RouteObject[];
  navigation?: NavigationItem[];
}
