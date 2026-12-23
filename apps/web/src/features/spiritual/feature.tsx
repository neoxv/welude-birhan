import type { Feature } from '../../app/feature.ts';
import { SpiritualTab } from './spiritual-tab.tsx';

export default {
  profileTabs: [
    {
      order: 80,
      path: 'spiritual',
      label: 'spiritual:title',
      needs: 'spiritual_details.view',
      content: SpiritualTab,
    },
  ],
} satisfies Feature;
