import type { Feature } from '../../app/feature.ts';
import { DuplicatesPage } from './duplicates-page.tsx';

export default {
  routes: [
    {
      path: '/members/duplicates',
      element: <DuplicatesPage />,
      // An HR Head says which of two Memberships is right, and only that.
      needsInSection: ['duplicates.resolve', 'decisions.record'],
    },
  ],
  navigation: [
    {
      group: 'members',
      order: 20,
      to: '/members/duplicates',
      label: 'merging:title',
      icon: 'pair',
    },
  ],
} satisfies Feature;
