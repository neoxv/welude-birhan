import { useMutation, useQueryClient } from '@tanstack/react-query';
import { NewLaterEntry, SessionDetails, type SessionPeople } from '@wbssms/shared/attendance';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { readInputs, useWrongFields } from '../../form.ts';
import { PartForm } from '../../ui/part-form.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { useAccess } from '../identity/session.ts';
import { sessionsKey } from './attendance.ts';
import { EnterByName } from './check-in-by-name.tsx';

interface Props {
  session: SessionDetails;
  people: SessionPeople['items'];
}

/** Whether, by whom and why the attendance was entered after the day, for everyone who sees it. */
export function EnteredLater({ session: { enteredLater } }: { session: SessionDetails }) {
  const { t } = useTranslation();
  const { showMoment } = useDates();
  if (!enteredLater) return null;
  const { at, by: username, reason } = enteredLater;
  const said = { username, time: showMoment(at) };
  return (
    <p>
      {reason
        ? t('attendance:laterEntry.because', { ...said, reason })
        : t('attendance:laterEntry.entered', said)}
    </p>
  );
}

/** Enters who came to a past Session from a paper list, as long as that is possible. */
export function LaterEntry({ session, people }: Props) {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const access = useAccess();
  if (!session.canEnterUntil) return null;
  const day = showDate(session.canEnterUntil);
  if (!access.mayAnywhere('attendance.correct')) {
    return !session.enteredLater && <p>{t('attendance:laterEntry.possible', { day })}</p>;
  }
  if (!session.enteredLater) return <Begin session={session} day={day} />;
  return (
    <>
      <p>{t('attendance:laterEntry.until', { day })}</p>
      <EnterByName sessionId={session.id} people={people} />
    </>
  );
}

function Begin({ session, day }: { session: SessionDetails; day: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const { isWrong, check } = useWrongFields(form);
  const begin = useMutation({
    mutationFn: (entry: NewLaterEntry) =>
      request(SessionDetails, 'POST', `/attendance/sessions/${session.id}/later-entry`, entry),
    // Also after a refusal: then somebody else has just begun, or it is too late.
    onSettled: () => queryClient.invalidateQueries({ queryKey: sessionsKey }),
  });
  return (
    <>
      <p>{t('attendance:laterEntry.possible', { day })}</p>
      <PartForm
        title={t('attendance:laterEntry.title')}
        submit={t('attendance:laterEntry.submit')}
        busy={begin.isPending}
        error={begin.error}
        form={form}
        onSubmit={(current) => {
          const entry = check(NewLaterEntry, readInputs(current, {}));
          if (entry) begin.mutate(entry);
        }}
      >
        <p>{t('attendance:laterEntry.explanation')}</p>
        <TextField
          label={t('attendance:laterEntry.reason')}
          name="reason"
          autoComplete="off"
          hint={t('attendance:laterEntry.reasonHint')}
          error={isWrong('reason') ? t('attendance:laterEntry.reasonMissing') : undefined}
        />
      </PartForm>
    </>
  );
}
