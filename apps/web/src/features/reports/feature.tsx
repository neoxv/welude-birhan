import type { Feature } from '../../app/feature.ts';
import { AttendancePage } from './attendance-page.tsx';
import { AttendanceTab } from './attendance-tab.tsx';
import { MembersPage } from './members-page.tsx';
import { ReportsPage } from './reports-page.tsx';
import { SchoolAttendancePage } from './school-attendance-page.tsx';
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
    { path: '/reports/attendance', element: <AttendancePage />, needsInSection: ['reports.view'] },
    { path: '/reports/school', element: <SchoolTotalsPage />, needs: ['reports.view_totals'] },
    {
      path: '/reports/school-attendance',
      element: <SchoolAttendancePage />,
      needs: ['reports.view_totals'],
    },
  ],
  navigation: [
    { group: 'reports', order: 10, to: '/reports', label: 'reports:title', icon: 'chart' },
  ],
  profileTabs: [
    {
      order: 55,
      path: 'attendance',
      label: 'attendanceReports:history.title',
      needs: 'reports.view',
      content: AttendanceTab,
    },
  ],
  shortcuts: [
    {
      order: 50,
      to: '/reports',
      title: 'home:shortcuts.reports.title',
      about: 'home:shortcuts.reports.about',
      icon: 'chart',
    },
  ],
} satisfies Feature;
