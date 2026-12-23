import type { Feature } from '../../app/feature.ts';
import { FamilyTab } from './family-tab.tsx';

export default {
  profileTabs: [
    {
      order: 15,
      path: 'family',
      label: 'family:title',
      needs: 'personal_details.view',
      content: FamilyTab,
    },
  ],
} satisfies Feature;
