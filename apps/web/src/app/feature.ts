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

export interface NavigationItem {
  group: (typeof navigationGroups)[number];
  /** Position within the group. Leave gaps of ten so that others can go in between. */
  order: number;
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
  routes?: RouteObject[];
  /** Shown on their own page, without signing in. */
  publicRoutes?: RouteObject[];
  navigation?: NavigationItem[];
}
