import type { Feature } from '../../app/feature.ts';
import { HomePage } from './home-page.tsx';

export default {
  routes: [{ path: '/', element: <HomePage /> }],
  navigation: [{ group: 'home', order: 10, to: '/', label: 'home:title', icon: 'home' }],
} satisfies Feature;
