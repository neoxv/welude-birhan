import type { Feature, PageRoute } from '../../app/feature.ts';
import { FollowUpPage } from './follow-up-page.tsx';
import { followUpLists } from './lists.tsx';

const page = {
  element: <FollowUpPage />,
  needsInSection: followUpLists.map(({ needs }) => needs),
} satisfies Partial<PageRoute>;

export default {
  routes: [
    { path: '/follow-up', ...page },
    { path: '/follow-up/:list', ...page },
  ],
  navigation: [
    { group: 'members', order: 40, to: '/follow-up', label: 'followUp:title', icon: 'todo' },
  ],
} satisfies Feature;
