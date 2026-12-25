import type { Feature } from '../../app/feature.ts';
import { PeoplePage } from './people-page.tsx';
import { ContactTab } from './profile/contact-tab.tsx';
import { OverviewTab } from './profile/overview-tab.tsx';
import { ProfilePage } from './profile/profile-page.tsx';
import { WorkTab } from './profile/work-tab.tsx';
import { RegisterPage } from './register/register-page.tsx';

export default {
  routes: [
    { path: '/members', element: <PeoplePage />, needsInSection: ['basic_details.view'] },
    { path: '/members/new', element: <RegisterPage />, needsInSection: ['people.register'] },
    {
      path: '/members/:id/:tab?',
      element: <ProfilePage />,
      needsInSection: ['basic_details.view'],
    },
  ],
  navigation: [
    { group: 'members', order: 10, to: '/members', label: 'people:list.title', icon: 'people' },
  ],
  profileTabs: [
    {
      order: 10,
      path: 'overview',
      label: 'people:profile.overview',
      needs: 'basic_details.view',
      content: OverviewTab,
    },
    {
      order: 20,
      path: 'contact',
      label: 'people:profile.contact',
      needs: 'personal_details.view',
      content: ContactTab,
    },
    {
      order: 30,
      path: 'work',
      label: 'people:profile.work',
      needs: 'personal_details.view',
      content: WorkTab,
    },
  ],
  shortcuts: [
    {
      order: 10,
      to: '/members',
      title: 'home:shortcuts.find.title',
      about: 'home:shortcuts.find.about',
      icon: 'people',
    },
    {
      order: 20,
      to: '/members/new',
      title: 'home:shortcuts.add.title',
      about: 'home:shortcuts.add.about',
      icon: 'add',
    },
  ],
} satisfies Feature;
