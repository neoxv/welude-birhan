import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ScanResult, type SessionDetails } from '@wbssms/shared/attendance';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { request } from '../../../api.ts';
import { sessionQuery, sessionsKey } from '../attendance.ts';
import type { Look } from './decoder.ts';
import { play } from './sounds.ts';

/** After this long without an answer the operator is told that there is none. */
const ANSWER_WITHIN_MS = 8_000;
/** A card out of sight for less than this was only blurred or turned, and not shown again. */
const AWAY_MS = 1_500;
/** After a failure the operator shows the card again at once, and a second scan does no harm. */
const AWAY_AFTER_FAILURE_MS = 500;

/**
 * A result stays for at least this long, also if the next card is there already. That happens only
 * after a slow answer: people who come one after the other take longer to hold up a card.
 */
const SHOWN_AT_LEAST_MS = 800;
/**
 * A result goes when its card has been out of sight for this long, so that nobody takes it for that
 * of the next person. The next card that can be read never waits for this.
 */
const CLEAR_AFTER_MS = 4_000;
/** The operator is told after this long that a code cannot be read. Held cards take less. */
const UNREAD_AFTER_MS = 2_000;
/** A code that is hard to read is not recognised as one in every picture. */
const UNREAD_GAP_MS = 600;
/** After this long without any code there is a hint on how to hold a card. */
const QUIET_AFTER_MS = 15_000;
/** How many of the last scans are listed. */
const LISTED = 3;

/**
 * What the camera sees, as far as the operator needs to know: several cards, of which none is
 * scanned, one that cannot be read, or nothing for a while. Undefined until it runs.
 */
export type Sight = 'clear' | 'several' | 'unread' | 'quiet' | undefined;

/** A scan that is over. Kept only while the page is open. */
export interface PastScan {
  number: number;
  /** By the clock of the phone, because a scan that failed has no other time. */
  at: string;
  result?: ScanResult;
  error?: Error;
}

/**
 * Turns what the camera sees into scans. A card is scanned once each time that it is shown, however
 * often the camera sees it. One scan waits for the answer to the one before: what the page says is
 * always about the last card, and only the server's answer makes it a success.
 */
export function useScans(sessionId: string, isConnected: boolean) {
  const queryClient = useQueryClient();
  const { queryKey } = sessionQuery(sessionId);
  const card = useRef<{ text: string; seenAt: number }>(undefined);
  const isWaiting = useRef(false);
  /** When the last result was put on the page. */
  const shownAt = useRef(-SHOWN_AT_LEAST_MS);
  const [sight, setSight] = useState<Sight>();
  const lastRead = useRef(0);
  const unread = useRef<{ since: number; seenAt: number }>(undefined);
  const [past, setPast] = useState<PastScan[]>([]);
  const remember = (came: Pick<PastScan, 'result' | 'error'>) =>
    setPast((before) => [
      { ...came, number: (before[0]?.number ?? 0) + 1, at: new Date().toISOString() },
      ...before.slice(0, LISTED - 1),
    ]);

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
      remember({ result });
      if (result.outcome === 'refused') return play(result.record ? 'repeat' : 'refused');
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
    onError: (error) => {
      remember({ error });
      play('refused');
      // The Session may just have closed.
      void queryClient.invalidateQueries({ queryKey: sessionsKey });
    },
  });

  const { data: result, error, submittedAt, reset } = scan;
  // Only now the page has the result. On a slow phone that is a while after the answer came, and the
  // next scan would remove a result that nobody has seen.
  useEffect(() => {
    if (!result && !error) return;
    isWaiting.current = false;
    shownAt.current = performance.now();
  }, [result, error]);
  useEffect(() => {
    if (!result && !error) return;
    const timer = setInterval(() => {
      const shownUntil = Math.max(card.current?.seenAt ?? 0, shownAt.current);
      // What is held up now is something else.
      const wait = sight === 'unread' ? UNREAD_AFTER_MS : CLEAR_AFTER_MS;
      if (!isWaiting.current && performance.now() - shownUntil > wait) reset();
    }, 200);
    return () => clearInterval(timer);
  }, [result, error, sight, reset]);

  // A failure stays, because that is how the operator learns that the card was not confirmed.
  // A scan that has just begun removes the result itself, and its own answer must still be shown.
  const onDisconnected = useEffectEvent(() => {
    if (result && !isWaiting.current) reset();
  });
  useEffect(() => {
    if (!isConnected) onDisconnected();
  }, [isConnected]);

  /** Whose card would it be if there are several? The operator could not tell, so nobody is scanned. */
  const judge = ({ codes, hasUnread }: Look, now: number): Sight => {
    if (codes.length > 0 || !lastRead.current) lastRead.current = now;
    if (codes.length > 0) unread.current = undefined;
    else if (hasUnread) unread.current = { since: unread.current?.since ?? now, seenAt: now };
    else if (unread.current && now - unread.current.seenAt > UNREAD_GAP_MS)
      unread.current = undefined;
    if (codes.length > 1) return 'several';
    if (unread.current && now - unread.current.since > UNREAD_AFTER_MS) return 'unread';
    return now - lastRead.current > QUIET_AFTER_MS ? 'quiet' : 'clear';
  };

  const onSeen = (look: Look) => {
    const { codes } = look;
    const now = performance.now();
    setSight(judge(look, now));
    const last = card.current;
    const isShownAgain =
      !last || now - last.seenAt > (scan.isError ? AWAY_AFTER_FAILURE_MS : AWAY_MS);
    if (last && codes.includes(last.text) && (!isShownAgain || isWaiting.current)) {
      last.seenAt = now;
      return;
    }
    const [text] = codes;
    if (text === undefined || codes.length > 1 || isWaiting.current) return;
    if (now - shownAt.current < SHOWN_AT_LEAST_MS) return;
    card.current = { text, seenAt: now };
    isWaiting.current = true;
    scan.mutate(text);
  };

  return {
    onSeen,
    sight,
    isWaiting: scan.isPending,
    result,
    error,
    /** Another number for each scan. */
    number: submittedAt,
    past,
    /** For when the camera is turned on or off. Forgets an old result, but not one still to come. */
    clear: () => {
      setSight(undefined);
      lastRead.current = 0;
      unread.current = undefined;
      if (!isWaiting.current) reset();
    },
  };
}
