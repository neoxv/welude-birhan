import type { Feature } from '../../app/feature.ts';
import { BatchPage } from './batch-page.tsx';
import { ImportPage } from './import-page.tsx';

export default {
  routes: [
    { path: '/members/import', element: <ImportPage />, needs: ['import.upload'] },
    { path: '/members/import/:id', element: <BatchPage />, needs: ['import.upload'] },
  ],
  navigation: [
    { group: 'members', order: 30, to: '/members/import', label: 'import:title', icon: 'upload' },
  ],
  shortcuts: [
    {
      order: 90,
      to: '/members/import',
      title: 'home:shortcuts.import.title',
      about: 'home:shortcuts.import.about',
      icon: 'upload',
    },
  ],
} satisfies Feature;
