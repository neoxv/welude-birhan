import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  type Attendee,
  CheckedIn,
  type CheckInByName as Request,
  CheckInReason,
  NameSearch,
  type SessionPeople,
} from '@wbssms/shared/attendance';
import { fullName } from '@wbssms/shared/people';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { useSectionNames } from '../people/people.ts';
import { searchByName, sessionsKey } from './attendance.ts';
import styles from './attendance.module.css';

interface Props {
  sessionId: string;
  /** Who is known to be here already. */
  people: SessionPeople['items'];
}

/** Finds someone by name, asks why they have no card and checks them in: three steps, one hand. */
export function CheckInByName({ sessionId, people }: Props) {
  const { t } = useTranslation();
  const { showMoment } = useDates();
  const sectionName = useSectionNames();
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [tooShort, setTooShort] = useState(false);
  const [chosen, setChosen] = useState<Attendee>();
  const search = useMutation({ mutationFn: (name: string) => searchByName(sessionId, name) });
  const checkIn = useMutation({
    mutationFn: (body: Request) =>
      request(CheckedIn, 'POST', `/attendance/sessions/${sessionId}/check-ins`, body),
    onSuccess: () => {
      setChosen(undefined);
      search.reset();
      if (input.current) {
        input.current.value = '';
        input.current.focus();
      }
    },
    // Also after a refusal: the Session may just have closed.
    onSettled: () => queryClient.invalidateQueries({ queryKey: sessionsKey }),
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (search.isPending) return;
    const { data } = NameSearch.safeParse({ name: input.current?.value });
    setTooShort(!data);
    setChosen(undefined);
    checkIn.reset();
    if (data) search.mutate(data.name);
    else input.current?.focus();
  };

  const nameOf = (person: Attendee) => fullName(person);
  const about = (person: Attendee) =>
    t('attendance:checkIn.about', {
      number: person.memberNumber ?? t('people:learner'),
      section: person.sectionId ? sectionName(person.sectionId) : t('people:section.none'),
    });
  const timeOf = (person: Attendee) =>
    people.find((item) => item.person.id === person.id)?.record?.recordedAt;
  const { data: found } = search;
  const { data: done } = checkIn;

  return (
    <section className={styles.checkIn} aria-label={t('attendance:checkIn.title')}>
      <h2>{t('attendance:checkIn.title')}</h2>
      <form className={styles.search} role="search" noValidate onSubmit={submit}>
        <TextField
          ref={input}
          label={t('attendance:fields.name')}
          name="name"
          type="search"
          autoComplete="off"
          enterKeyHint="search"
          hint={t('attendance:checkIn.nameHint')}
          error={tooShort ? t('attendance:checkIn.tooShort') : undefined}
        />
        <Button type="submit" busy={search.isPending}>
          {t('attendance:checkIn.search')}
        </Button>
      </form>
      <Notice>
        {done &&
          t(done.isRepeat ? 'attendance:checkIn.repeat' : 'attendance:checkIn.done', {
            name: nameOf(done.person),
            status: t(`attendance:statuses.${done.record.status}`),
            time: showMoment(done.record.recordedAt),
          })}
      </Notice>
      {search.error && <Failure error={search.error} />}
      {checkIn.error && <Failure error={checkIn.error} />}
      {chosen ? (
        <Reasons
          name={nameOf(chosen)}
          about={about(chosen)}
          busy={checkIn.isPending}
          onChoose={(reason) => checkIn.mutate({ personId: chosen.id, reason })}
          onCancel={() => setChosen(undefined)}
        />
      ) : (
        <>
          <p role="status">
            {found &&
              (found.items.length === 0
                ? t('attendance:checkIn.nobody')
                : t(found.hasMore ? 'attendance:checkIn.more' : 'attendance:checkIn.found', {
                    count: found.items.length,
                  }))}
          </p>
          {found && found.items.length > 0 && (
            <ul className={styles.found}>
              {found.items.map((person) => {
                const since = timeOf(person);
                return (
                  <li key={person.id}>
                    <button
                      type="button"
                      onClick={() => {
                        checkIn.reset();
                        setChosen(person);
                      }}
                    >
                      <strong>{nameOf(person)}</strong>
                      <span>{about(person)}</span>
                      {since && (
                        <span>{t('attendance:checkIn.already', { time: showMoment(since) })}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

interface ReasonsProps {
  name: string;
  about: string;
  busy: boolean;
  onChoose: (reason: CheckInReason) => void;
  onCancel: () => void;
}

/** The answer to the question is what checks the person in, so there is always one. */
function Reasons({ name, about, busy, onChoose, onCancel }: ReasonsProps) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that opened this is gone, so the focus moves on to the question.
  useEffect(() => heading.current?.focus(), []);

  return (
    <div className={styles.part}>
      <h3 ref={heading} tabIndex={-1}>
        {t('attendance:checkIn.why', { name })}
      </h3>
      <p>{about}</p>
      <div className={styles.reasons}>
        {CheckInReason.options.map((reason) => (
          <Button key={reason} look="main" busy={busy} onClick={() => onChoose(reason)}>
            {t(`attendance:reasons.${reason}`)}
          </Button>
        ))}
        <Button onClick={onCancel}>{t('attendance:checkIn.cancel')}</Button>
      </div>
    </div>
  );
}
