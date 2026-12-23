import type { Access } from '@wbssms/shared/access';
import { type Feature, type NavigationItem, navigationGroups, type PageRoute } from './feature.ts';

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

function pageOf({ to }: NavigationItem): PageRoute {
  const page = pages.find(({ path }) => path === to);
  if (!page) throw new Error(`The menu leads to ${to}, which is not the path of a page`);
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
