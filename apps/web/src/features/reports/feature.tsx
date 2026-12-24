import type { Feature } from '../../app/feature.ts';
import { MembersPage } from './members-page.tsx';
import { ReportsPage } from './reports-page.tsx';
import { SchoolTotalsPage } from './school-totals-page.tsx';

export default {
  routes: [
    {
      path: '/reports',
      element: <ReportsPage />,
      needs: ['reports.view_totals'],
      needsInSection: ['reports.view'],
    },
    { path: '/reports/members', element: <MembersPage />, needsInSection: ['reports.view'] },
    { path: '/reports/school', element: <SchoolTotalsPage />, needs: ['reports.view_totals'] },
  ],
  navigation: [{ group: 'reports', order: 10, to: '/reports', label: 'reports:title' }],
} satisfies Feature;
