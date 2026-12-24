import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type MergeComparison, StandingChoice } from '@wbssms/shared/merging';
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

interface Props {
  comparison: MergeComparison;
  onDone: () => void;
}

/** Lets an HR Head say which of two Memberships of one person is right where they do not agree. */
export function StandingForm({ comparison: { sides, state }, onDone }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const { isWrong, check } = useWrongFields(form);
  const shownPeriod = useShownPeriod();
  const record = useMutation({
    mutationFn: (choice: StandingChoice) => command('POST', '/duplicate-pairs/standing', choice),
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
        const draft = readInputs(event.currentTarget, { state });
        const other = sides.find(({ id }) => id !== draft.rightId);
        const choice = check(StandingChoice, { ...draft, otherId: other?.id });
        if (choice) record.mutate(choice);
      }}
    >
      <h3>{t('merging:standing.title')}</h3>
      <p>{t('merging:standing.explanation')}</p>
      <Options
        legend={t('merging:standing.which')}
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
