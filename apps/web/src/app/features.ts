import type { Access } from '@wbssms/shared/access';
import { type Feature, type NavigationItem, navigationGroups, type PageRoute } from './feature.ts';

const features = Object.values(
  import.meta.glob<Feature>('../features/*/feature.tsx', { eager: true, import: 'default' }),
);

export const pages = features.flatMap((feature) => feature.routes ?? []);
export const publicRoutes = features.flatMap((feature) => feature.publicRoutes ?? []);

const items = features
  .flatMap((feature) => feature.navigation ?? [])
  .sort((a, b) => a.order - b.order)
  .map((item) => ({ ...item, page: pageOf(item) }));

function pageOf({ to }: NavigationItem): PageRoute {
  const page = pages.find(({ path }) => path === to);
  if (!page) throw new Error(`The menu leads to ${to}, which is not the path of a page`);
  return page;
}

export function mayOpen({ needs }: Pick<PageRoute, 'needs'>, access: Access): boolean {
  return !needs || needs.some((permission) => access.mayAnywhere(permission));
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
