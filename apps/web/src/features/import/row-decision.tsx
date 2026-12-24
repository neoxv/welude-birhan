import { useQuery } from '@tanstack/react-query';
import type {
  Compared,
  ImportComparison,
  ImportDuplicate,
  SameOrOther,
} from '@wbssms/shared/import';
import { fullName } from '@wbssms/shared/people';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useDates } from '../../dates.ts';
import { Button } from '../../ui/button.tsx';
import { Choice } from '../../ui/choice.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Table } from '../../ui/table.tsx';
import { isOnlyRelative } from '../duplicates/duplicates.ts';
import { useSectionNames } from '../people/people.ts';
import { Findings } from './findings.tsx';
import { comparisonQuery, useReasons, useRowDecision } from './import.ts';
import styles from './import.module.css';

/** One row beside everyone whom it resembles, in place of the list of rows. */
export function RowDecision({ batchId, number }: { batchId: string; number: number }) {
  const { t } = useTranslation();
  const { data, error, refetch } = useQuery(comparisonQuery(batchId, number));
  const [parameters] = useSearchParams();
  const list = new URLSearchParams(parameters);
  list.delete('row');
  return (
    <section className={styles.list} aria-labelledby="import-row">
      <p>
        <Link to={`?${list}`}>{t('import:decision.back')}</Link>
      </p>
      {error && <Failure error={error} onRetry={() => void refetch()} />}
      {!data && !error && <p>{t('app:loading')}</p>}
      {data && <Questions batchId={batchId} comparison={data} back={`?${list}`} />}
    </section>
  );
}

interface QuestionsProps {
  batchId: string;
  comparison: ImportComparison;
  back: string;
}

function Questions({ batchId, comparison, back }: QuestionsProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { row } = comparison;
  const heading = useRef<HTMLHeadingElement>(null);
  // It takes the place of the list.
  useEffect(() => heading.current?.focus(), []);
  const questions = row.duplicates.filter(({ isSame }) => !isSame);
  const [answers, setAnswers] = useState<Record<string, SameOrOther>>(() =>
    Object.fromEntries(questions.flatMap(({ id, answer }) => (answer ? [[id, answer]] : []))),
  );
  const decide = useRowDecision(batchId, row.number);
  const save = (leaveOut: boolean) =>
    decide.mutate(
      {
        leaveOut,
        answers: questions.flatMap(({ id }) => {
          const answer = answers[id];
          return answer ? [{ id, answer }] : [];
        }),
      },
      { onSuccess: () => void navigate(back) },
    );

  return (
    <>
      <h2 id="import-row" ref={heading} tabIndex={-1}>
        {t('import:decision.title', { number: row.number, name: row.name })}
      </h2>
      {row.state === 'error' && (
        <>
          <Findings row={{ ...row, duplicates: [], notices: [], dates: [], missing: [] }} />
          <p>{t('import:decision.sentBack')}</p>
        </>
      )}
      {row.state === 'left_out' && <p>{t('import:decision.isLeftOut')}</p>}
      <p>{t(`import:decision.${questions.length > 0 ? 'explanation' : 'nothing'}`)}</p>
      {questions.map((question) => (
        <Question
          key={question.id}
          question={question}
          comparison={comparison}
          answer={answers[question.id]}
          onAnswer={(answer) => setAnswers({ ...answers, [question.id]: answer })}
        />
      ))}
      {decide.error && <Failure error={decide.error} />}
      <div className={styles.actions}>
        {(questions.length > 0 || row.state === 'error' || row.state === 'left_out') && (
          <Button look="main" busy={decide.isPending} onClick={() => save(false)}>
            {t('import:decision.save')}
          </Button>
        )}
        {row.state !== 'left_out' && (
          <Button busy={decide.isPending} onClick={() => save(true)}>
            {t('import:decision.leaveOut')}
          </Button>
        )}
      </div>
    </>
  );
}

interface QuestionProps {
  question: ImportDuplicate;
  comparison: ImportComparison;
  answer: SameOrOther | undefined;
  onAnswer: (answer: SameOrOther) => void;
}

function Question({ question, comparison, answer, onAnswer }: QuestionProps) {
  const { t } = useTranslation();
  const reasonsOf = useReasons();
  const { id, about, person, row, canBeSame } = question;
  const name = person ? fullName(person) : (row?.name ?? '');
  const title = t(`import:decision.${about}`, { name });
  const isRegistered = person && !isOnlyRelative(person);
  const hint =
    about === 'guardian' ? 'guardian' : row ? 'row' : isRegistered ? 'learner' : 'relative';
  const other = comparison.others.find((each) => each.id === id);
  return (
    <article className={styles.question} aria-label={title}>
      <h3>{title}</h3>
      {other ? (
        <Side
          name={title}
          inRow={(about === 'person' ? comparison.person : comparison.guardian)!}
          inRowLabel={t(`import:decision.${about === 'person' ? 'inRow' : 'inRowGuardian'}`)}
          other={other}
          otherLabel={
            row
              ? t(`import:decision.${row.as === 'person' ? 'otherRow' : 'otherGuardian'}`, {
                  row: row.number,
                })
              : t('import:decision.onRecord')
          }
        />
      ) : (
        <p>{t('import:decision.unknown')}</p>
      )}
      <p>{reasonsOf(question)}</p>
      <p>{t(canBeSame ? `import:decision.hint.${hint}` : 'import:decision.ownGuardian')}</p>
      <Choice<SameOrOther | ''>
        label={title}
        value={answer ?? ''}
        onChange={(chosen) => chosen && onAnswer(chosen)}
        options={[
          ...(canBeSame ? [{ value: 'same' as const, label: t('import:decision.same') }] : []),
          { value: 'other', label: t('import:decision.other') },
        ]}
      />
    </article>
  );
}

interface SideProps {
  name: string;
  inRow: Compared;
  inRowLabel: string;
  other: Compared;
  otherLabel: string;
}

/** Two people beside each other, with whatever is known of at least one of them. */
function Side({ name, inRow, inRowLabel, other, otherLabel }: SideProps) {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const sectionName = useSectionNames();
  const details: [string, (someone: Compared) => string | null][] = [
    [t('people:fields.givenName'), ({ givenName }) => givenName],
    [t('people:fields.fatherName'), ({ fatherName }) => fatherName],
    [t('people:fields.grandfatherName'), ({ grandfatherName }) => grandfatherName],
    [t('people:fields.gender'), ({ gender }) => gender && t(`people:genders.${gender}`)],
    [t('people:fields.birthDate'), ({ birthDate }) => birthDate && showDate(birthDate)],
    [t('people:fields.phones'), ({ phones }) => phones.join(', ')],
    [t('duplicates:guardian'), ({ guardian }) => guardian && fullName(guardian)],
    [t('people:fields.sectionId'), ({ sectionId }) => sectionId && sectionName(sectionId)],
    [t('membership:fields.memberNumber'), ({ memberNumber }) => memberNumber],
    [
      t('membership:fields.category'),
      ({ category }) => category && t(`membership:categories.${category}`),
    ],
    [t('membership:fields.status'), ({ status }) => status && t(`membership:statuses.${status}`)],
  ];
  const shown = (value: string | null) => value || t('people:form.unknown');
  return (
    <Table
      name={name}
      rows={details.filter(([, valueOf]) => valueOf(inRow) || valueOf(other))}
      rowKey={([label]) => label}
      columns={[
        { label: t('duplicates:detail'), cell: ([label]) => label },
        { label: inRowLabel, cell: ([, valueOf]) => shown(valueOf(inRow)) },
        { label: otherLabel, cell: ([, valueOf]) => shown(valueOf(other)) },
      ]}
    />
  );
}
