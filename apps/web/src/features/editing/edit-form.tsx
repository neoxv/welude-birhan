import { useMutation, useQuery } from '@tanstack/react-query';
import type { RecordedDate } from '@wbssms/shared/calendar';
import { Reason } from '@wbssms/shared/editing';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiFailure } from '../../api.ts';
import { useWrongFields } from '../../form.ts';
import { listsQuery } from '../../school.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { Table } from '../../ui/table.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { Recorded } from '../people/profile/recorded.tsx';
import type { Opened, Part } from './editable-part.tsx';
import styles from './editing.module.css';
import { changesBetween, readDetails } from './read-details.ts';
import { type Details, type Field, useShownDetails } from './shown-details.ts';

interface Change {
  version: number;
  reason: string | null;
  changes: Partial<Details>;
  ageConfirmed?: true;
}

interface Props {
  part: Part;
  opened: Opened;
  reopen: () => Promise<Opened>;
  save: (change: Change) => Promise<void>;
  onSaved: () => void;
  onCancel: () => void;
}

/** Where the form began. It begins again when someone else has changed the record meanwhile. */
interface Beginning {
  /** What was recorded then. Only what differs from it is sent. */
  recorded: Opened;
  /** What the inputs hold: that, or what the user had typed before. */
  start: Partial<Details>;
  reason: string;
  /** What someone else changed since the beginning before this one. */
  meanwhile?: { before: Partial<Details>; now: Partial<Details>; typed: Partial<Details> };
  round: number;
}

/** Edits some details, with a reason where one is needed. */
export function EditForm({ part, opened, reopen, save, onSaved, onCancel }: Props) {
  const { t } = useTranslation();
  const form = useRef<HTMLFormElement>(null);
  const lists = useQuery(listsQuery);
  const [beginning, setBeginning] = useState<Beginning>({
    recorded: opened,
    start: opened.details,
    reason: '',
    round: 0,
  });
  /** The birth date that does not fit the Category, until the user confirms it or types another. */
  const [asked, setAsked] = useState<Details['birthDate']>();
  const [isUnchanged, setIsUnchanged] = useState(false);
  const { isWrong, setWrong } = useWrongFields(form);
  const { recorded, start, reason, meanwhile, round } = beginning;

  /** Starts from the record as it is now, with everything that the user typed. */
  const beginAgain = (now: Opened, sent: Change) => {
    // They may have typed on while the save was on its way.
    const read = form.current && readDetails(form.current, part.fields);
    const typed =
      read && 'details' in read ? changesBetween(recorded.details, read.details) : sent.changes;
    setAsked(undefined);
    setBeginning({
      recorded: now,
      start: { ...now.details, ...typed },
      reason: form.current ? typedReason(form.current) : (sent.reason ?? ''),
      meanwhile: {
        before: recorded.details,
        now: changesBetween(recorded.details, now.details),
        typed,
      },
      round: round + 1,
    });
  };

  const change = useMutation({
    mutationFn: async (sent: Change): Promise<Opened | undefined> => {
      try {
        await save(sent);
      } catch (error) {
        const isLate = error instanceof ApiFailure && error.code === 'editing.changed_meanwhile';
        if (!isLate) throw error;
        return reopen();
      }
    },
    onSuccess: (now, sent) => (now ? beginAgain(now, sent) : onSaved()),
    onError: (error, { changes: { birthDate } }) => {
      const isRefusal = error instanceof ApiFailure;
      const isUnlike = isRefusal && error.code === 'editing.age_unlike_category';
      setAsked(isUnlike ? birthDate : undefined);
      if (!isRefusal) return;
      setWrong(error.fields.map(({ path }) => path.replace(/^(changes|contact)\./, '')));
    },
  });

  const submit = (filled: HTMLFormElement, isConfirmed = false) => {
    if (change.isPending) return;
    const read = readDetails(filled, part.fields);
    const why = typedReason(filled);
    const wrong = [
      ...('wrong' in read ? read.wrong : []),
      ...(why && !Reason.safeParse(why).success ? ['reason'] : []),
    ];
    setWrong(wrong);
    if ('wrong' in read || wrong.length > 0) return;
    const changes = changesBetween(recorded.details, read.details);
    const hasChanges = Object.keys(changes).length > 0;
    setIsUnchanged(!hasChanges);
    if (!hasChanges) return;
    const isAsked = asked && changes.birthDate && sameBirth(asked, changes.birthDate);
    change.mutate({
      ...{ version: recorded.version, reason: why || null, changes },
      ...(isConfirmed && isAsked && { ageConfirmed: true }),
    });
  };

  const heading = useRef<HTMLHeadingElement>(null);
  // Takes people who do not see the page to what has just appeared: the form, or the news in it.
  const isReady = lists.data !== undefined;
  useEffect(() => heading.current?.focus(), [round, isReady]);

  if (lists.error) {
    return <Failure error={lists.error} onRetry={() => void lists.refetch()} />;
  }
  if (!isReady) return <p>{t('app:loading')}</p>;
  const Inputs = part.inputs;
  const needsReason =
    change.error instanceof ApiFailure && change.error.code === 'editing.reason_needed';

  return (
    <form
      ref={form}
      className={styles.form}
      noValidate
      aria-label={t(part.title)}
      onSubmit={(event) => {
        event.preventDefault();
        submit(event.currentTarget);
      }}
    >
      <h2 ref={meanwhile ? undefined : heading} tabIndex={-1}>
        {t(part.title)}
      </h2>
      {meanwhile && <Meanwhile {...meanwhile} heading={heading} />}
      {/* Another beginning needs other inputs, because they keep what they began with. */}
      <Inputs key={round} start={start} isWrong={isWrong} />
      <TextField
        key={`reason ${round}`}
        label={t('editing:reason.label')}
        name="reason"
        autoComplete="off"
        defaultValue={reason}
        hint={t('editing:reason.hint')}
        error={
          isWrong('reason')
            ? t(needsReason ? 'editing:reason.missing' : 'editing:reason.wrong')
            : undefined
        }
      />
      {change.error && !needsReason && !asked && <Failure error={change.error} />}
      {asked && (
        <UnlikeCategory
          birthDate={asked}
          busy={change.isPending}
          onConfirm={() => form.current && submit(form.current, true)}
        />
      )}
      <Notice>{isUnchanged ? t('editing:nothingChanged') : undefined}</Notice>
      <div className={styles.actions}>
        <Button type="submit" look="main" busy={change.isPending}>
          {t('editing:save')}
        </Button>
        <Button onClick={onCancel}>{t('editing:cancel')}</Button>
      </div>
    </form>
  );
}

const sameBirth = (one: RecordedDate, other: RecordedDate) =>
  one.date === other.date && one.precision === other.precision;

const typedReason = (form: HTMLFormElement) => String(new FormData(form).get('reason')).trim();

interface MeanwhileProps extends NonNullable<Beginning['meanwhile']> {
  heading: React.Ref<HTMLHeadingElement>;
}

/** Says what someone else changed, and what that means for what the user typed. */
function Meanwhile({ before, now, typed, heading }: MeanwhileProps) {
  const { t } = useTranslation();
  const { label, show } = useShownDetails();
  const fields = Object.keys(now) as Field[];
  return (
    <section className={styles.warning}>
      <h3 ref={heading} tabIndex={-1}>
        {t('editing:meanwhile.title')}
      </h3>
      <p>{t('editing:meanwhile.explanation')}</p>
      {fields.length === 0 ? (
        <p>{t('editing:meanwhile.nothingElse')}</p>
      ) : (
        <Table
          name={t('editing:meanwhile.title')}
          rows={fields}
          rowKey={(field) => field}
          columns={[
            { label: t('editing:history.detail'), cell: label },
            {
              label: t('editing:history.old'),
              cell: (field) => <Recorded>{show(field, before[field])}</Recorded>,
            },
            {
              label: t('editing:meanwhile.nowRecorded'),
              cell: (field) => <Recorded>{show(field, now[field])}</Recorded>,
            },
            {
              label: t('editing:meanwhile.yours'),
              cell: (field) =>
                field in typed ? (
                  <Recorded>{show(field, typed[field])}</Recorded>
                ) : (
                  t('editing:meanwhile.kept')
                ),
            },
          ]}
        />
      )}
    </section>
  );
}

interface UnlikeCategoryProps {
  /** What was sent. Another object each time that it is asked about, even if it is the same date. */
  birthDate: RecordedDate;
  busy: boolean;
  onConfirm: () => void;
}

/** Asks whether a birth date is right that does not fit the Category. */
function UnlikeCategory({ birthDate, busy, onConfirm }: UnlikeCategoryProps) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
    // The focus brings only the heading into view, and not what there is to read and to press.
    heading.current?.parentElement?.scrollIntoView({ block: 'nearest' });
  }, [birthDate]);
  return (
    <section className={styles.warning}>
      <h3 ref={heading} tabIndex={-1}>
        {t('editing:unlikeCategory.title')}
      </h3>
      <p>{t('editing:unlikeCategory.explanation')}</p>
      <div className={styles.actions}>
        <Button busy={busy} onClick={onConfirm}>
          {t('editing:unlikeCategory.confirm')}
        </Button>
      </div>
    </section>
  );
}
