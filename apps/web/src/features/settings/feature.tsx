import type { Feature } from '../../app/feature.ts';
import { HistoryPage } from './history-page.tsx';
import { ListsPage } from './lists-page.tsx';
import { NumberFormatPage } from './number-format-page.tsx';
import { OrganizationPage } from './organization-page.tsx';
import { SectionsPage } from './sections-page.tsx';
import { ThresholdsPage } from './thresholds-page.tsx';

export default {
  routes: [
    { path: '/admin/organization', element: <OrganizationPage />, needs: ['settings.manage'] },
    { path: '/admin/sections', element: <SectionsPage />, needs: ['settings.manage'] },
    { path: '/admin/number-format', element: <NumberFormatPage />, needs: ['settings.manage'] },
    { path: '/admin/lists', element: <ListsPage />, needs: ['settings.manage'] },
    { path: '/admin/settings', element: <ThresholdsPage />, needs: ['settings.manage'] },
    {
      path: '/admin/setting-history',
      element: <HistoryPage />,
      needs: ['settings.view_history'],
    },
  ],
  navigation: [
    {
      group: 'administration',
      order: 20,
      to: '/admin/organization',
      label: 'settings:organization.title',
      icon: 'building',
    },
    {
      group: 'administration',
      order: 30,
      to: '/admin/sections',
      label: 'settings:sectionsPage.title',
      icon: 'sections',
    },
    {
      group: 'administration',
      order: 40,
      to: '/admin/number-format',
      label: 'settings:numberFormat.title',
      icon: 'number',
    },
    {
      group: 'administration',
      order: 50,
      to: '/admin/lists',
      label: 'settings:listsPage.title',
      icon: 'list',
    },
    {
      group: 'administration',
      order: 60,
      to: '/admin/settings',
      label: 'settings:thresholds.title',
      icon: 'settings',
    },
    {
      group: 'administration',
      order: 70,
      to: '/admin/setting-history',
      label: 'settings:history.title',
      icon: 'history',
    },
  ],
  shortcuts: [
    {
      order: 80,
      to: '/admin/organization',
      title: 'home:shortcuts.school.title',
      about: 'home:shortcuts.school.about',
      icon: 'building',
    },
  ],
} satisfies Feature;
