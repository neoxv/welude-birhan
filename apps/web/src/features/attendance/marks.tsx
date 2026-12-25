import type { AttendanceStatus, Session } from '@wbssms/shared/attendance';
import type { ReactNode } from 'react';
import { Badge } from '../../ui/badge.tsx';
import { useStateNames } from './attendance.ts';
import styles from './marks.module.css';

/** The state of a Session. It stands out while something was forgotten. */
export function SessionState({ session }: { session: Pick<Session, 'state' | 'attendance'> }) {
  const stateName = useStateNames();
  const { state, attendance } = session;
  const wasForgotten = attendance.timing === 'after' && (state === 'scheduled' || state === 'open');
  const tone = wasForgotten ? 'notable' : state === 'open' ? 'good' : 'plain';
  return <Badge tone={tone}>{stateName(session)}</Badge>;
}

/** Says, in the words given, whether someone came. The dot before them helps to look down a list. */
export const AttendanceMark = (props: { status: AttendanceStatus; children: ReactNode }) => (
  <span className={`${styles.mark} ${styles[props.status]}`}>{props.children}</span>
);
