import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Relatives } from '@wbssms/shared/family';
import { type MergeComparison, Pair } from '@wbssms/shared/merging';
import { fullName } from '@wbssms/shared/people';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { command } from '../../api.ts';
import { readInputs, useWrongFields } from '../../form.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { Page } from '../../ui/page.tsx';
import { PartForm } from '../../ui/part-form.tsx';
import { OnlyOwnSections } from '../duplicates/duplicate-question.tsx';
import { useAccess } from '../identity/session.ts';
import { peopleKey } from '../people/people.ts';
import { PersonSearch } from '../people/person-search.tsx';
import { HrHeadForm } from './hr-head-form.tsx';
import { MergeForm } from './merge-form.tsx';
import { comparisonKey, comparisonQuery, pairsQuery } from './merging.ts';
import styles from './merging.module.css';
import { SideBySide } from './side-by-side.tsx';

const addressOf = (one: string, other: string) => ({
  search: `?${new URLSearchParams({ one, other })}`,
});

/** People who may be on record twice, and one such pair beside each other. */
export function DuplicatesPage() {
  const { t } = useTranslation();
  const access = useAccess();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const pair = Pair.safeParse({ one: params.get('one'), other: params.get('other') }).data;
  const [done, setDone] = useState<{ message: string; openId?: string }>();
  const { data, error, refetch } = useQuery(pairsQuery);

  /** The pair is dealt with. Everything about the two may be different now. */
  const finish = (message: string, openId?: string) => {
    setDone({ message, ...(openId && { openId }) });
    setParams({}, { replace: true });
    void queryClient.invalidateQueries({
      // The two cannot be compared any more once they are one.
      predicate: ({ queryKey }) => !comparisonKey.every((part, index) => queryKey[index] === part),
    });
  };
  const isChosen = (ids: string[]) => !!pair && ids.includes(pair.one) && ids.includes(pair.other);

  return (
    <Page title={t('merging:title')}>
      <p>{t('merging:explanation')}</p>
      <OnlyOwnSections />
      <Notice>{done?.message}</Notice>
      {done?.openId && <Link to={`/members/${done.openId}`}>{t('merging:open')}</Link>}
      <div className={styles.beside}>
        <div className={styles.part}>
          <section className={styles.part} aria-labelledby="pairs">
            <h2 id="pairs">{t('merging:pairs.title')}</h2>
            {error && <Failure error={error} onRetry={() => void refetch()} />}
            {!data && !error && <p>{t('app:loading')}</p>}
            {data?.items.length === 0 && <p>{t('merging:pairs.none')}</p>}
            {data && data.items.length > 0 && (
              <ul className={styles.pairs}>
                {data.items.map(({ people: [one, other], needsHrHead }) => (
                  <li key={`${one.id} ${other.id}`}>
                    <Link
                      to={addressOf(one.id, other.id)}
                      aria-current={isChosen([one.id, other.id]) || undefined}
                      onClick={() => setDone(undefined)}
                    >
                      {[one, other].map((person) => (
                        <span key={person.id}>
                          {[fullName(person), person.memberNumber].filter(Boolean).join(' · ')}
                        </span>
                      ))}
                      {needsHrHead && <small>{t('merging:pairs.needsHrHead')}</small>}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {access.mayAnywhere('duplicates.resolve') && (
            <OtherPair
              onChosen={({ one, other }) => {
                setDone(undefined);
                setParams({ one, other });
              }}
            />
          )}
        </div>
        {pair ? (
          <Comparison key={`${pair.one} ${pair.other}`} pair={pair} onDone={finish} />
        ) : (
          <p>{t('merging:compare.choose')}</p>
        )}
      </div>
    </Page>
  );
}

/** Two people who are not in the list, because their names are too different. */
function OtherPair({ onChosen }: { onChosen: (pair: Pair) => void }) {
  const { t } = useTranslation();
  const form = useRef<HTMLFormElement>(null);
  const { isWrong, check } = useWrongFields(form);
  const [isSame, setIsSame] = useState(false);
  return (
    <PartForm
      title={t('merging:other.title')}
      submit={t('merging:other.submit')}
      busy={false}
      error={null}
      form={form}
      onSubmit={(current) => {
        const draft = readInputs(current, {});
        const pair = check(Pair, draft);
        setIsSame(!!draft.one && draft.one === draft.other);
        if (pair) onChosen(pair);
      }}
    >
      {(['one', 'other'] as const).map((name) => (
        <fieldset key={name} className={styles.options}>
          <legend>{t(`merging:other.${name}`)}</legend>
          <PersonSearch
            name={name}
            path="/relatives/search"
            answer={Relatives}
            isWrong={isWrong(name)}
          />
        </fieldset>
      ))}
      <p className={styles.error} role="status">
        {isSame && t('merging:other.same')}
      </p>
    </PartForm>
  );
}

interface ComparisonProps {
  pair: Pair;
  onDone: (message: string, openId?: string) => void;
}

function Comparison({ pair, onDone }: ComparisonProps) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  const { data, error, refetch } = useQuery(comparisonQuery(pair.one, pair.other));
  // On a phone it is below the list.
  useEffect(() => heading.current?.focus(), []);
  return (
    <section className={styles.part} aria-labelledby="comparison">
      <h2 id="comparison" ref={heading} tabIndex={-1}>
        {t('merging:compare.title')}
      </h2>
      {error && !data && <Failure error={error} onRetry={() => void refetch()} />}
      {!data && !error && <p>{t('app:loading')}</p>}
      {data && <Compared comparison={data} pair={pair} onDone={onDone} />}
    </section>
  );
}

/** Lets a Records Officer send a pair to the HR Heads that they do not find by themselves. */
function AskHrHead({ pair, isListed }: { pair: Pair; isListed: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const ask = useMutation({
    mutationFn: () => command('POST', '/duplicate-pairs/hr-head-request', pair),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: peopleKey }),
  });
  return (
    <div className={styles.part}>
      <Notice>{ask.isSuccess ? t('merging:ask.done') : undefined}</Notice>
      {isListed && !ask.isSuccess && <p>{t('merging:ask.listed')}</p>}
      {!isListed && !ask.isSuccess && (
        <>
          <p>{t('merging:ask.explanation')}</p>
          {ask.error && <Failure error={ask.error} />}
          <Button busy={ask.isPending} onClick={() => ask.mutate()}>
            {t('merging:ask.submit')}
          </Button>
        </>
      )}
    </div>
  );
}

function Compared({ comparison, pair, onDone }: ComparisonProps & { comparison: MergeComparison }) {
  const { t } = useTranslation();
  const [isDecided, setIsDecided] = useState(false);
  const { sides, reasons, outcome, blockedBy, mayJoin, question } = comparison;
  const names = { one: fullName(sides[0]), other: fullName(sides[1]) };
  const notSame = useMutation({
    mutationFn: () => command('POST', '/duplicate-pairs/not-duplicate', pair),
    onSuccess: () => onDone(t('merging:notSame.done', names)),
  });
  const canAsk = mayJoin && !blockedBy && outcome.needsHrHead && !question;
  const canJoin = mayJoin && !blockedBy && !outcome.needsHrHead;
  const isRight = sides.findIndex(({ id }) => id === outcome.standingOf);

  return (
    <>
      <p>{t('merging:pairs.pair', names)}</p>
      {reasons.length > 0 && (
        <div>
          <h3>{t('duplicates:why')}</h3>
          <ul>
            {reasons.map((reason) => (
              <li key={reason}>{t(`duplicates:reasons.${reason}`)}</li>
            ))}
          </ul>
        </div>
      )}
      <Notice>{isDecided ? t('merging:hrHead.done') : undefined}</Notice>
      {comparison.isDecidedNotDuplicate && <p>{t('merging:notSame.already')}</p>}
      {blockedBy === 'own_record' && <p>{t('merging:blocked.own_record')}</p>}
      {(blockedBy === 'related' || blockedBy === 'one_has_left') && (
        <p>{t(`merging:errors.${blockedBy}`)}</p>
      )}
      {outcome.needsHrHead && !question && <p>{t('merging:errors.hr_head_needed')}</p>}
      {canAsk && <AskHrHead pair={pair} isListed={comparison.isListed} />}
      {isRight >= 0 && <p>{t('merging:hrHead.settled', { number: isRight + 1 })}</p>}
      {!mayJoin && !outcome.needsHrHead && <p>{t('merging:blocked.role')}</p>}
      {mayJoin && (!comparison.isDecidedNotDuplicate || comparison.isListed) && (
        <div className={styles.part}>
          <p>{t('merging:notSame.explanation')}</p>
          {notSame.error && <Failure error={notSame.error} />}
          <Button busy={notSame.isPending} onClick={() => notSame.mutate()}>
            {t('merging:notSame.submit')}
          </Button>
        </div>
      )}
      {canJoin ? (
        <MergeForm comparison={comparison} onJoined={(id) => onDone(t('merging:joined'), id)} />
      ) : (
        <SideBySide sides={sides} mayChoose={false} isWrong={() => false} />
      )}
      {question && (
        <HrHeadForm comparison={comparison} question={question} onDone={() => setIsDecided(true)} />
      )}
    </>
  );
}
