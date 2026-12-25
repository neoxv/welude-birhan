import { type SessionDetails, type SessionPeople, hasCome } from '@wbssms/shared/attendance';
import { fullName } from '@wbssms/shared/people';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDates } from '../../dates.ts';
import { Button } from '../../ui/button.tsx';
import { Notice } from '../../ui/notice.tsx';
import { Table } from '../../ui/table.tsx';
import { useAccess } from '../identity/session.ts';
import styles from './attendance.module.css';
import { type PersonAt, usePersonColumns } from './columns.tsx';
import { AttendanceMark } from './marks.tsx';
import { AddSomeone, CorrectSomeone } from './correction-form.tsx';

interface Props {
  session: SessionDetails;
  people: SessionPeople;
}

const cameTo = ({ record }: PersonAt) => hasCome(record?.status);

/** Who came to a closed Session and who did not, and for whoever may do so a way to correct it. */
export function PeopleOfClosed({ session, people: { items, withheld } }: Props) {
  const { t } = useTranslation();
  const access = useAccess();
  const { name, number, section, method } = usePersonColumns();
  const [chosen, setChosen] = useState<string>();
  const [done, setDone] = useState<string>();
  const [added, setAdded] = useState(0);
  const above = useRef<HTMLDivElement>(null);
  const canCorrect = session.state === 'closed' && access.mayAnywhere('attendance.correct');
  const person = canCorrect && items.find((item) => item.person.id === chosen);

  // The form is gone, so the focus moves on to where it was.
  const finish = (message?: string) => {
    setChosen(undefined);
    setDone(message);
    above.current?.focus();
  };
  const status = {
    label: t('attendance:fields.status'),
    cell: (item: PersonAt) =>
      item.record && (
        <AttendanceMark status={item.record.status}>
          <StatusOf item={item} />
        </AttendanceMark>
      ),
  };
  const forCorrecting = [
    ...(items.some(({ corrections }) => corrections)
      ? [
          {
            label: t('attendance:corrections.title'),
            cell: (item: PersonAt) => <CorrectionsOf item={item} />,
          },
        ]
      : []),
    ...(canCorrect
      ? [
          {
            label: t('attendance:corrections.action'),
            cell: (item: PersonAt) =>
              item.corrections &&
              (item.corrections.isOwn ? (
                t('attendance:corrections.own')
              ) : (
                <Button
                  aria-label={t('attendance:corrections.correct', { name: fullName(item.person) })}
                  onClick={() => {
                    setDone(undefined);
                    setChosen(item.person.id);
                  }}
                >
                  {t('attendance:corrections.start')}
                </Button>
              )),
          },
        ]
      : []),
  ];
  const lists = [
    {
      title: t('attendance:session.here'),
      rows: items.filter(cameTo),
      columns: [status, number, section, method, ...forCorrecting],
    },
    {
      title: t('attendance:closing.didNotCome'),
      rows: items.filter((item) => item.record && !cameTo(item)),
      columns: [status, number, section, ...forCorrecting],
    },
    {
      title: t('attendance:closing.takenOff'),
      rows: items.filter(({ record }) => !record),
      columns: [number, section, ...forCorrecting],
    },
  ];

  return (
    <>
      {withheld > 0 && (
        <p>
          {access.mayAnywhere('basic_details.view')
            ? t('attendance:session.otherSections', { count: withheld })
            : t('attendance:session.namesWithheld')}
        </p>
      )}
      <div ref={above} tabIndex={-1}>
        <Notice>{done}</Notice>
      </div>
      {person && (
        <CorrectSomeone
          key={person.person.id}
          sessionId={session.id}
          item={person}
          onDone={finish}
          onCancel={() => finish()}
        />
      )}
      {lists.map(
        ({ title, rows, columns }) =>
          rows.length > 0 && (
            <section key={title} className={styles.part}>
              <h2>{title}</h2>
              <Table
                name={title}
                stacked
                rows={rows}
                rowKey={(item) => item.person.id}
                columns={[name, ...columns]}
              />
            </section>
          ),
      )}
      {items.length === 0 && withheld === 0 && <p>{t('attendance:closing.nobody')}</p>}
      {canCorrect && (
        <AddSomeone
          // A new form, and so an empty and closed one, after each person.
          key={`added ${added}`}
          sessionId={session.id}
          onDone={(message) => {
            finish(message);
            setAdded((count) => count + 1);
          }}
        />
      )}
    </>
  );
}

/** When the Session closed, and until when it can be corrected. */
export function ClosedOn({
  session: { state, closing },
  hasJustClosed,
}: {
  session: SessionDetails;
  hasJustClosed: boolean;
}) {
  const { t } = useTranslation();
  const { showDate, showMoment, today } = useDates();
  const text = useRef<HTMLParagraphElement>(null);
  // The button that closed it is gone, so the focus moves on to what came of it.
  const isClosed = closing !== null;
  useEffect(() => {
    if (hasJustClosed && isClosed) text.current?.focus();
  }, [hasJustClosed, isClosed]);
  if (!closing) return null;
  // Locked before its last day to correct: then its month is stored for Auditors.
  const said =
    state !== 'locked'
      ? 'attendance:closing.closed'
      : today > closing.lastDayToCorrect
        ? 'attendance:closing.locked'
        : 'attendance:closing.lockedByMonth';

  return (
    <p ref={text} tabIndex={-1}>
      {t(said, {
        time: showMoment(closing.closedAt),
        day: showDate(closing.lastDayToCorrect),
      })}
    </p>
  );
}

function StatusOf({ item: { record } }: { item: PersonAt }) {
  const { t } = useTranslation();
  const { showMoment } = useDates();
  if (!record) return null;
  const status = t(`attendance:statuses.${record.status}`);
  // A corrected record may be of someone who was never checked in, or not of this person.
  if (record.isCorrected) return t('attendance:corrections.corrected', { status });
  if (!record.method) return status;
  return t('attendance:session.statusAt', { status, time: showMoment(record.recordedAt) });
}

function CorrectionsOf({ item: { record, corrections } }: { item: PersonAt }) {
  const { t } = useTranslation();
  const { showMoment } = useDates();
  if (!corrections) return null;
  const { ifMissing, made } = corrections;
  const statusOf = (status: (typeof made)[number]['from']) =>
    status ? t(`attendance:statuses.${status}`) : t('attendance:corrections.nothing');
  const wasMissing = record?.status === 'absent' || record?.status === 'excused';

  return (
    <>
      {made.length > 0 && (
        <ul className={styles.history}>
          {made.map(({ from, to, reason, correctedAt, correctedBy }) => (
            <li key={`${correctedAt} ${from} ${to}`}>
              {t('attendance:corrections.made', { from: statusOf(from), to: statusOf(to), reason })}
              <small>
                {t('attendance:corrections.by', {
                  username: correctedBy,
                  time: showMoment(correctedAt),
                })}
              </small>
            </li>
          ))}
        </ul>
      )}
      {wasMissing && ifMissing !== record.status && (
        <span>{t(`attendance:corrections.changedSince.${ifMissing ?? 'none'}`)}</span>
      )}
    </>
  );
}
