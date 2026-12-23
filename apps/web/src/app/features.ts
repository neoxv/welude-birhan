import { type Feature, navigationGroups } from './feature.ts';

const features = Object.values(
  import.meta.glob<Feature>('../features/*/feature.tsx', { eager: true, import: 'default' }),
);

export const routes = features.flatMap((feature) => feature.routes ?? []);
export const publicRoutes = features.flatMap((feature) => feature.publicRoutes ?? []);

export const navigation = navigationGroups
  .map((group) => ({
    group,
    items: features
      .flatMap((feature) => feature.navigation ?? [])
      .filter((item) => item.group === group)
      .sort((a, b) => a.order - b.order),
  }))
  .filter(({ items }) => items.length > 0);
