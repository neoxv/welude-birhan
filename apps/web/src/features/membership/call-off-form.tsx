import type { PlannedChange } from '@wbssms/shared/decisions';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDates } from '../../dates.ts';
import { readInputs, useWrongFields } from '../../form.ts';
import { SelectField } from '../../ui/select-field.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { DecisionSteps, EndsSpecialRegular } from './decision-steps.tsx';
import { useValueNames } from './membership.ts';

interface Props {
  personId: string;
  planned: PlannedChange[];
  onDone: (message: string | undefined) => void;
}

/** Lets an HR Head call off a change that is recorded but has not begun. */
export function CallOffForm({ personId, planned, onDone }: Props) {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const valueName = useValueNames();
  const form = useRef<HTMLFormElement>(null);
  const wrongFields = useWrongFields(form);
  const { isWrong } = wrongFields;
  const [chosen, setChosen] = useState(planned.length === 1 ? planned[0]!.id : '');
  const plan = planned.find(({ id }) => id === chosen);
  const nameOf = (change: PlannedChange) =>
    t('membership:callingOff.plan', {
      change: t('membership:said', {
        field: t(`membership:timeline.kinds.${change.kind}`),
        value: valueName(change.kind, change.value),
      }),
      date: showDate(change.startsOn),
    });

  return (
    <DecisionSteps
      title={t('membership:callingOff.title')}
      submit={t('membership:callingOff.submit')}
      done={t('membership:callingOff.done')}
      personId={personId}
      form={form}
      wrongFields={wrongFields}
      read={(current) => readInputs(current, { kind: 'calling_off' })}
      facts={(decision) =>
        decision.kind === 'calling_off'
          ? [
              [t('membership:decisions.which'), t('membership:callingOff.kind')],
              [t('membership:callingOff.which'), plan && nameOf(plan)],
              [t('membership:fields.reason'), decision.reason],
              [
                t('membership:fields.decisionReference'),
                decision.decisionReference ?? t('membership:decisions.summary.none'),
              ],
            ]
          : []
      }
      effects={plan?.endsSpecialRegular && <EndsSpecialRegular />}
      onDone={onDone}
    >
      <p>{t('membership:callingOff.explanation')}</p>
      <SelectField
        label={t('membership:callingOff.which')}
        name="plannedId"
        emptyOption={t('people:form.choose')}
        options={planned.map((change) => ({ value: change.id, label: nameOf(change) }))}
        value={plan?.id ?? ''}
        onChange={(event) => setChosen(event.target.value)}
        error={isWrong('plannedId') ? t('membership:callingOff.whichMissing') : undefined}
      />
      {plan?.endsSpecialRegular && <EndsSpecialRegular />}
      <TextField
        label={t('membership:fields.reason')}
        name="reason"
        autoComplete="off"
        hint={t('membership:decisions.reasonHint')}
        error={isWrong('reason') ? t('membership:decisions.reasonWrong') : undefined}
      />
      <TextField
        label={t('membership:fields.decisionReference')}
        name="decisionReference"
        autoComplete="off"
        hint={t('membership:decisions.optional', { hint: t('membership:form.referenceHint') })}
        error={isWrong('decisionReference') ? t('membership:form.textMissing') : undefined}
      />
    </DecisionSteps>
  );
}
