import type { Access } from '@wbssms/shared/access';
import { type Feature, navigationGroups, type PageRoute } from './feature.ts';

const features = Object.values(
  import.meta.glob<Feature>('../features/*/feature.tsx', { eager: true, import: 'default' }),
);

export const pages = features.flatMap((feature) => feature.routes ?? []);
export const publicRoutes = features.flatMap((feature) => feature.publicRoutes ?? []);

export const profileTabs = features
  .flatMap((feature) => feature.profileTabs ?? [])
  .sort((a, b) => a.order - b.order);

const items = features
  .flatMap((feature) => feature.navigation ?? [])
  .sort((a, b) => a.order - b.order)
  .map((item) => ({ ...item, page: pageOf(item) }));

const shortcuts = features
  .flatMap((feature) => feature.shortcuts ?? [])
  .sort((a, b) => a.order - b.order)
  .map((shortcut) => ({ ...shortcut, page: pageOf(shortcut) }));

function pageOf({ to }: { to: string }): PageRoute {
  const page = pages.find(({ path }) => path === to);
  if (!page)
    throw new Error(`The menu or the home page leads to ${to}, which is not the path of a page`);
  return page;
}

export type Needs = Pick<PageRoute, 'needs' | 'needsInSection'>;

export function mayOpen({ needs, needsInSection }: Needs, access: Access): boolean {
  if (!needs && !needsInSection) return true;
  return (
    !!needs?.some((permission) => access.may(permission)) ||
    !!needsInSection?.some((permission) => access.mayAnywhere(permission))
  );
}

/** The menu for a user: the groups that have something they can open. */
export function navigationFor(access: Access) {
  return navigationGroups
    .map((group) => ({
      group,
      items: items.filter((item) => item.group === group && mayOpen(item.page, access)),
    }))
    .filter((entry) => entry.items.length > 0);
}

/** What the home page offers a user. */
export const shortcutsFor = (access: Access) =>
  shortcuts.filter(({ page }) => mayOpen(page, access));
