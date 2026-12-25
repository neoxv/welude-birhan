import type { Status } from '@wbssms/shared/standing';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../ui/badge.tsx';

const tones = {
  probation: 'plain',
  active: 'good',
  on_leave: 'plain',
  suspended: 'notable',
  terminated: 'plain',
} as const;

/** The Status of a Member. */
export function StatusBadge({ status }: { status: Status }) {
  const { t } = useTranslation();
  return <Badge tone={tones[status]}>{t(`membership:statuses.${status}`)}</Badge>;
}
