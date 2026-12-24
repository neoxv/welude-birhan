import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  type Attendee,
  CheckedIn,
  DoorReason,
  EnteredPerson,
  FoundPeople,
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
import { sessionsKey, useAbout } from './attendance.ts';
import styles from './attendance.module.css';

interface Props {
  sessionId: string;
  /** Who is known to be here already. */
  people: SessionPeople['items'];
}

/** Finds someone by name, asks why they have no card and checks them in: three steps, one hand. */
export function CheckInByName(props: Props) {
  const { t } = useTranslation();
  return (
    <ByName
      {...props}
      title={t('attendance:checkIn.title')}
      searchPath="name-search"
      path="check-ins"
      found="attendance:checkIn.found"
      question="attendance:checkIn.why"
      answers={DoorReason.options.map((reason) => ({
        label: t(`attendance:reasons.${reason}`),
        said: { reason },
      }))}
    />
  );
}

/** The same for someone on the paper list of a past Session. It says whether they came in time. */
export function EnterByName(props: Props) {
  const { t } = useTranslation();
  return (
    <ByName
      {...props}
      title={t('attendance:laterEntry.search')}
      searchPath="later-entry/name-search"
      path="later-entry/people"
      found="attendance:laterEntry.found"
      question="attendance:laterEntry.how"
      answers={EnteredPerson.shape.status.options.map((status) => ({
        label: t(`attendance:statuses.${status}`),
        said: { status },
      }))}
    />
  );
}

/** What is said about someone with one press, which also puts them on record. */
interface Answer {
  label: string;
  said: { reason: DoorReason } | { status: EnteredPerson['status'] };
}

interface ByNameProps extends Props {
  title: string;
  /** Under the address of the Session. */
  searchPath: string;
  path: string;
  /** Texts. */
  found: 'attendance:checkIn.found' | 'attendance:laterEntry.found';
  question: 'attendance:checkIn.why' | 'attendance:laterEntry.how';
  answers: Answer[];
}

function ByName(props: ByNameProps) {
  const { sessionId, people, title, answers } = props;
  const { t } = useTranslation();
  const { showMoment } = useDates();
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [tooShort, setTooShort] = useState(false);
  const [chosen, setChosen] = useState<Attendee>();
  const address = `/attendance/sessions/${sessionId}`;
  const search = useMutation({
    mutationFn: (name: string) =>
      request(FoundPeople, 'POST', `${address}/${props.searchPath}`, { name }),
  });
  const checkIn = useMutation({
    mutationFn: (body: { personId: string } & Answer['said']) =>
      request(CheckedIn, 'POST', `${address}/${props.path}`, body),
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
  const about = useAbout();
  const timeOf = (person: Attendee) =>
    people.find((item) => item.person.id === person.id)?.record?.recordedAt;
  const { data: found } = search;
  const { data: done } = checkIn;

  return (
    <section className={styles.checkIn} aria-label={title}>
      <h2>{title}</h2>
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
          [
            t(done.isRepeat ? 'attendance:checkIn.repeat' : 'attendance:checkIn.done', {
              name: nameOf(done.person),
              status: t(`attendance:statuses.${done.record.status}`),
              time: showMoment(done.record.recordedAt),
            }),
            ...(done.isSuspended ? [t('attendance:checkIn.suspended')] : []),
          ].join(' ')}
      </Notice>
      {search.error && <Failure error={search.error} />}
      {checkIn.error && <Failure error={checkIn.error} />}
      {chosen ? (
        <Question
          question={t(props.question, { name: nameOf(chosen) })}
          answers={answers}
          about={about(chosen)}
          busy={checkIn.isPending}
          onChoose={(said) => checkIn.mutate({ personId: chosen.id, ...said })}
          onCancel={() => setChosen(undefined)}
        />
      ) : (
        <>
          <p role="status">
            {found &&
              (found.items.length === 0
                ? t('attendance:checkIn.nobody')
                : t(found.hasMore ? 'attendance:checkIn.more' : props.found, {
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

interface QuestionProps {
  question: string;
  answers: Answer[];
  about: string;
  busy: boolean;
  onChoose: (said: Answer['said']) => void;
  onCancel: () => void;
}

/** The answer to the question is what checks the person in, so there is always one. */
function Question({ question, answers, about, busy, onChoose, onCancel }: QuestionProps) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that opened this is gone, so the focus moves on to the question.
  useEffect(() => heading.current?.focus(), []);

  return (
    <div className={styles.part}>
      <h3 ref={heading} tabIndex={-1}>
        {question}
      </h3>
      <p>{about}</p>
      <div className={styles.reasons}>
        {answers.map(({ label, said }) => (
          <Button key={label} look="main" busy={busy} onClick={() => onChoose(said)}>
            {label}
          </Button>
        ))}
        <Button onClick={onCancel}>{t('attendance:checkIn.cancel')}</Button>
      </div>
    </div>
  );
}
