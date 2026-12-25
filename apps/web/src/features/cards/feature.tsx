import type { Feature } from '../../app/feature.ts';
import { CardTab } from './card-tab.tsx';
import { CardsPage } from './cards-page.tsx';

export default {
  routes: [{ path: '/cards', element: <CardsPage />, needsInSection: ['cards.manage'] }],
  navigation: [{ group: 'members', order: 50, to: '/cards', label: 'cards:title', icon: 'card' }],
  profileTabs: [
    {
      order: 60,
      path: 'card',
      label: 'cards:person.title',
      needs: 'cards.manage',
      content: CardTab,
    },
  ],
  shortcuts: [
    {
      order: 40,
      to: '/cards',
      title: 'home:shortcuts.cards.title',
      about: 'home:shortcuts.cards.about',
      icon: 'card',
    },
  ],
} satisfies Feature;
