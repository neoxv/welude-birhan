import type { Feature } from '../../app/feature.ts';
import { AuditLogPage } from './audit-log-page.tsx';

export default {
  routes: [{ path: '/audit', element: <AuditLogPage />, needs: ['audit_log.view'] }],
  navigation: [{ group: 'audit', order: 10, to: '/audit', label: 'audit:title', icon: 'shield' }],
  shortcuts: [
    {
      order: 60,
      to: '/audit',
      title: 'home:shortcuts.audit.title',
      about: 'home:shortcuts.audit.about',
      icon: 'shield',
    },
  ],
} satisfies Feature;
