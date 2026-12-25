import type { Feature } from '../../app/feature.ts';
import { NewSessionsPage } from './new-sessions-page.tsx';
import { ProgramsPage } from './programs-page.tsx';
import { ScannerPage } from './scanner/scanner-page.tsx';
import { SessionPage } from './session-page.tsx';
import { SessionsPage } from './sessions-page.tsx';

export default {
  routes: [
    {
      path: '/attendance/programs',
      element: <ProgramsPage />,
      needsInSection: ['programs.manage'],
    },
    { path: '/attendance/sessions', element: <SessionsPage />, needsInSection: ['sessions.run'] },
    {
      path: '/attendance/sessions/new',
      element: <NewSessionsPage />,
      needsInSection: ['sessions.run'],
    },
    {
      path: '/attendance/sessions/:id',
      element: <SessionPage />,
      needsInSection: ['sessions.run'],
    },
    {
      path: '/attendance/sessions/:id/scan',
      element: <ScannerPage />,
      needsInSection: ['sessions.run'],
      handle: { isFullScreen: true },
    },
  ],
  navigation: [
    {
      group: 'attendance',
      order: 10,
      to: '/attendance/sessions',
      label: 'attendance:sessions.title',
      icon: 'calendar',
    },
    {
      group: 'attendance',
      order: 20,
      to: '/attendance/programs',
      label: 'attendance:programs.title',
      icon: 'program',
    },
  ],
  shortcuts: [
    {
      order: 30,
      to: '/attendance/sessions',
      title: 'home:shortcuts.attendance.title',
      about: 'home:shortcuts.attendance.about',
      icon: 'calendar',
    },
  ],
} satisfies Feature;
