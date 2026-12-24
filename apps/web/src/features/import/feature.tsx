import type { Feature } from '../../app/feature.ts';
import { BatchPage } from './batch-page.tsx';
import { ImportPage } from './import-page.tsx';

export default {
  routes: [
    { path: '/members/import', element: <ImportPage />, needs: ['import.upload'] },
    { path: '/members/import/:id', element: <BatchPage />, needs: ['import.upload'] },
  ],
  navigation: [{ group: 'members', order: 30, to: '/members/import', label: 'import:title' }],
} satisfies Feature;
