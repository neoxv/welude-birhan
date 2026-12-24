import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ScanResult, type SessionDetails } from '@wbssms/shared/attendance';
import { useRef, useState } from 'react';
import { request } from '../../../api.ts';
import { sessionQuery, sessionsKey } from '../attendance.ts';
import { play } from './sounds.ts';

/** After this long without an answer the operator is told that there is none. */
const ANSWER_WITHIN_MS = 8_000;
/** A card out of sight for less than this was only blurred or turned, and not shown again. */
const AWAY_MS = 1_500;
/** After a failure the operator shows the card again at once, and a second scan does no harm. */
const AWAY_AFTER_FAILURE_MS = 500;

/** What the camera sees: several cards, of which none is scanned, or not. Undefined until it runs. */
export type Sight = 'clear' | 'several' | undefined;

/**
 * Turns what the camera sees into scans. A card is scanned once each time that it is shown, however
 * often the camera sees it. One scan waits for the answer to the one before: what the page says is
 * always about the last card, and only the server's answer makes it a success.
 */
export function useScans(sessionId: string) {
  const queryClient = useQueryClient();
  const { queryKey } = sessionQuery(sessionId);
  const card = useRef<{ text: string; seenAt: number }>(undefined);
  const isWaiting = useRef(false);
  const [sight, setSight] = useState<Sight>();

  const scan = useMutation({
    mutationFn: (text: string) =>
      request(
        ScanResult,
        'POST',
        `/attendance/sessions/${encodeURIComponent(sessionId)}/scans`,
        { text },
        { within: ANSWER_WITHIN_MS },
      ),
    onSuccess: async (result) => {
      if (result.outcome === 'refused') return play('refused');
      const { isRepeat, isSuspended, record } = result;
      play(isSuspended ? 'suspended' : isRepeat ? 'repeat' : 'checkedIn');
      if (isRepeat || (record.status !== 'present' && record.status !== 'late')) return;
      // Counted at once. An answer that is still on the way may be from before this scan.
      const { status } = record;
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<SessionDetails>(
        queryKey,
        (session) => session && { ...session, [status]: session[status] + 1 },
      );
    },
    onError: () => {
      play('refused');
      // The Session may just have closed.
      void queryClient.invalidateQueries({ queryKey: sessionsKey });
    },
    onSettled: () => {
      isWaiting.current = false;
    },
  });

  const onSeen = (codes: string[]) => {
    const now = performance.now();
    // Whose card would it be? The operator could not tell, so nobody is scanned.
    setSight(codes.length > 1 ? 'several' : 'clear');
    const last = card.current;
    const isShownAgain =
      !last || now - last.seenAt > (scan.isError ? AWAY_AFTER_FAILURE_MS : AWAY_MS);
    if (last && codes.includes(last.text) && (!isShownAgain || isWaiting.current)) {
      last.seenAt = now;
      return;
    }
    const [text] = codes;
    if (text === undefined || codes.length > 1 || isWaiting.current) return;
    card.current = { text, seenAt: now };
    isWaiting.current = true;
    scan.mutate(text);
  };

  return {
    onSeen,
    sight,
    isWaiting: scan.isPending,
    result: scan.data,
    error: scan.error,
    /** Another number for each scan. */
    number: scan.submittedAt,
    /** For when the camera is turned on or off. Forgets an old result, but not one still to come. */
    clear: () => {
      setSight(undefined);
      if (!isWaiting.current) scan.reset();
    },
  };
}
