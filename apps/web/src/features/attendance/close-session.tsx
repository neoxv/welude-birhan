import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SessionDetails } from '@wbssms/shared/attendance';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { sessionsKey } from './attendance.ts';
import styles from './attendance.module.css';

interface Props {
  session: SessionDetails;
  onClosed: () => void;
}

/** Closes an open Session, after saying what that does, because it cannot be opened again. */
export function CloseSession({ session, onClosed }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [isAsking, setIsAsking] = useState(false);
  const close = useMutation({
    mutationFn: () => request(SessionDetails, 'POST', `/attendance/sessions/${session.id}/close`),
    onSuccess: onClosed,
    // Also after a refusal: then someone else has just closed it.
    onSettled: () => queryClient.invalidateQueries({ queryKey: sessionsKey }),
  });

  return (
    <div className={styles.part}>
      {isAsking ? (
        <Question
          missing={session.missing}
          busy={close.isPending}
          onClose={() => close.mutate()}
          onCancel={() => {
            close.reset();
            setIsAsking(false);
          }}
        />
      ) : (
        <div>
          <Button onClick={() => setIsAsking(true)}>{t('attendance:closing.start')}</Button>
        </div>
      )}
      {close.error && <Failure error={close.error} />}
    </div>
  );
}

interface QuestionProps {
  missing: number | null;
  busy: boolean;
  onClose: () => void;
  onCancel: () => void;
}

function Question({ missing, busy, onClose, onCancel }: QuestionProps) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that opened this is gone, so the focus moves on to the question.
  useEffect(() => heading.current?.focus(), []);

  return (
    <>
      <h2 ref={heading} tabIndex={-1}>
        {t('attendance:closing.question')}
      </h2>
      <p>
        {missing === null
          ? t('attendance:closing.nobodyExpected')
          : t('attendance:closing.missing', { count: missing })}
      </p>
      <p>{t('attendance:closing.final')}</p>
      <div className={styles.buttons}>
        <Button look="main" busy={busy} onClick={onClose}>
          {t('attendance:closing.submit')}
        </Button>
        <Button onClick={onCancel}>{t('attendance:closing.cancel')}</Button>
      </div>
    </>
  );
}
