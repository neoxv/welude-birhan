import type { Feature } from '../../app/feature.ts';
import { MembershipTab } from './membership-tab.tsx';

export default {
  profileTabs: [
    {
      order: 40,
      path: 'membership',
      label: 'membership:title',
      needs: 'basic_details.view',
      content: MembershipTab,
    },
  ],
} satisfies Feature;
