import type { Permission } from '@wbssms/shared/access';
import type { PersonProfile } from '@wbssms/shared/people';
import type { ComponentType } from 'react';
import type { RouteObject } from 'react-router';
import type { IconName } from '../ui/icon.tsx';

/** The groups of the main menu, in order. Their names are at `app:navigation.<group>`. */
export const navigationGroups = [
  'home',
  'members',
  'attendance',
  'reports',
  'audit',
  'administration',
] as const;

export interface PageHandle {
  /** Leaves out the bar and the menu. The page itself must then lead back to another one. */
  isFullScreen?: boolean;
}

/** A page inside the shell. */
export type PageRoute = RouteObject & {
  path: string;
  handle?: PageHandle;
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
  icon: IconName;
}

/** Something that the home page offers, for whoever may open the page behind it. */
export interface Shortcut {
  /** Position among the shortcuts. Leave gaps of ten so that others can go in between. */
  order: number;
  /** The path of one of the feature's routes. */
  to: string;
  /** Translation keys: what to do, and a sentence about it. */
  title: string;
  about: string;
  icon: IconName;
}

/** A part of a person's profile, at `/members/<id>/<path>`. */
export interface ProfileTab {
  /** Position among the tabs. Leave gaps of ten so that others can go in between. */
  order: number;
  path: string;
  /** A translation key such as `people:profile.contact`. */
  label: string;
  /** Without this permission in the person's Section, a user does not see that the tab exists. */
  needs: Permission;
  /** Gets what the people module knows. It asks for anything else by itself, once it is open. */
  content: ComponentType<{ person: PersonProfile }>;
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
  shortcuts?: Shortcut[];
  profileTabs?: ProfileTab[];
}
