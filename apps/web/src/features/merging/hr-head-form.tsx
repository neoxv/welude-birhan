import { useMutation, useQueryClient } from '@tanstack/react-query';
import { HrHeadAnswer, type HrHeadQuestion, type MergeComparison } from '@wbssms/shared/merging';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { command } from '../../api.ts';
import { readInputs, useWrongFields } from '../../form.ts';
import { Button } from '../../ui/button.tsx';
import { Failure } from '../../ui/failure.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { peopleKey } from '../people/people.ts';
import { useShownPeriod } from './merging.ts';
import styles from './merging.module.css';
import { Options } from './options.tsx';

/** Which one is right has to be said if the two do not agree. */
const WithRight = HrHeadAnswer.refine(({ rightId }) => rightId !== null, { path: ['rightId'] });

interface Props {
  comparison: MergeComparison;
  question: HrHeadQuestion;
  onDone: () => void;
}

/**
 * Lets an HR Head say that two records can be joined, and which of the two Memberships is right if they
 * do not agree.
 */
export function HrHeadForm({ comparison, question, onDone }: Props) {
  const { sides, outcome, state } = comparison;
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const { isWrong, check } = useWrongFields(form);
  const shownPeriod = useShownPeriod();
  const record = useMutation({
    mutationFn: (answer: HrHeadAnswer) => command('POST', '/duplicate-pairs/answer', answer),
    onSuccess: onDone,
    onSettled: () => queryClient.invalidateQueries({ queryKey: peopleKey }),
  });

  return (
    <form
      ref={form}
      className={styles.part}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (record.isPending) return;
        const [one, other] = [sides[0].id, sides[1].id];
        const draft = readInputs(event.currentTarget, { one, other, state });
        const answer = check(question.isContested ? WithRight : HrHeadAnswer, draft);
        if (answer) record.mutate(answer);
      }}
    >
      <h3>{t(question.isContested ? 'merging:hrHead.contested' : 'merging:hrHead.title')}</h3>
      <p>
        {t(
          question.isContested
            ? 'merging:hrHead.contestedExplanation'
            : 'merging:hrHead.explanation',
        )}
      </p>
      {question.because.length > 0 && (
        <ul>
          {question.because.map((reason) => (
            <li key={reason}>{t(`merging:hrHead.because.${reason}`)}</li>
          ))}
        </ul>
      )}
      {question.isContested ? (
        <Options
          legend={t('merging:hrHead.which')}
          name="rightId"
          error={isWrong('rightId') ? t('merging:choose.missing') : undefined}
          options={sides.map((side, index) => ({
            value: side.id,
            label: (
              <>
                {t('merging:compare.record', { number: index + 1 })}
                {side.periods
                  .filter(({ kind }) => kind !== 'section')
                  .map((period) => (
                    <small key={`${period.kind} ${period.startsOn}`}>{shownPeriod(period)}</small>
                  ))}
              </>
            ),
          }))}
        />
      ) : (
        <>
          <p>{t('merging:hrHead.after')}</p>
          <ul>
            {outcome.standing.map((period) => (
              <li key={`${period.kind} ${period.startsOn}`}>{shownPeriod(period)}</li>
            ))}
          </ul>
        </>
      )}
      <TextField
        label={t('membership:fields.reason')}
        name="reason"
        autoComplete="off"
        hint={t('merging:choose.reasonHint')}
        error={isWrong('reason') ? t('merging:choose.reasonWrong') : undefined}
      />
      <TextField
        label={t('membership:fields.decisionReference')}
        name="decisionReference"
        autoComplete="off"
        hint={t('membership:decisions.optional', { hint: t('membership:form.referenceHint') })}
        error={isWrong('decisionReference') ? t('membership:form.textMissing') : undefined}
      />
      {record.error && <Failure error={record.error} />}
      <Button type="submit" look="main" busy={record.isPending}>
        {t('membership:decisions.submit')}
      </Button>
    </form>
  );
}
