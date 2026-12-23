import type { Feature } from '../../app/feature.ts';
import { AuditLogPage } from './audit-log-page.tsx';

export default {
  routes: [{ path: '/audit', element: <AuditLogPage />, needs: ['audit_log.view'] }],
  navigation: [{ group: 'audit', order: 10, to: '/audit', label: 'audit:title' }],
} satisfies Feature;
