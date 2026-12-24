import type { Feature } from '../../app/feature.ts';
import { HistoryTab } from './history.tsx';

export default {
  profileTabs: [
    {
      order: 90,
      path: 'history',
      label: 'editing:history.title',
      needs: 'basic_details.view',
      content: HistoryTab,
    },
  ],
} satisfies Feature;
