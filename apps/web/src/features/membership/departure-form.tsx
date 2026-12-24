import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DepartureMistake, NewDeparture, Return } from '@wbssms/shared/departures';
import type { PersonProfile } from '@wbssms/shared/people';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiFailure, command } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { readInputs, useWrongFields } from '../../form.ts';
import { DateField, type DateFieldValue } from '../../ui/date-field.tsx';
import { Failure } from '../../ui/failure.tsx';
import { PartForm } from '../../ui/part-form.tsx';
import { SelectField } from '../../ui/select-field.tsx';
import { TextField } from '../../ui/text-field.tsx';
import { peopleKey } from '../people/people.ts';
import { timelineQuery } from './membership.ts';

type Choice = 'left' | 'died' | 'back' | 'mistake';

/** Where each is sent, under the departures of the person, and what it says. */
const requests = {
  left: { path: '', contract: NewDeparture },
  died: { path: '', contract: NewDeparture },
  back: { path: '/return', contract: Return },
  mistake: { path: '/taking-back', contract: DepartureMistake },
} as const;

interface Props {
  person: PersonProfile;
  onDone: (message: string | undefined) => void;
}

/** Lets an HR Officer record that a Learner has left or died. For Members, a decision says so. */
export function DepartureForm({ person, onDone }: Props) {
  const { data, error, refetch } = useQuery(timelineQuery(person.id));
  const [recorded, setRecorded] = useState(0);
  if (error) return <Failure error={error} onRetry={() => void refetch()} />;
  if (!data) return null;
  const hasDied = data.departures?.some(
    ({ kind, mistake, ...one }) => kind === 'died' && !mistake && !one.return,
  );
  const choices: Choice[] = person.isLearner
    ? ['left', 'died']
    : hasDied
      ? ['mistake']
      : ['back', 'died', 'mistake'];
  return (
    <Fields
      // A new form, and so an empty and closed one, after each.
      key={recorded}
      {...{ personId: person.id, choices }}
      onDone={(message) => {
        onDone(message);
        if (message) setRecorded((count) => count + 1);
      }}
    />
  );
}

function Fields({
  personId,
  choices,
  onDone,
}: {
  personId: string;
  choices: Choice[];
  onDone: Props['onDone'];
}) {
  const { t } = useTranslation();
  const { today } = useDates();
  const queryClient = useQueryClient();
  const form = useRef<HTMLFormElement>(null);
  const { isWrong, check, setWrong } = useWrongFields(form);
  const [chosen, setChosen] = useState('');
  const [startsOn, setStartsOn] = useState<DateFieldValue>({ date: today, precision: 'day' });
  const choice = choices.find((each) => each === chosen);
  const record = useMutation({
    mutationFn: ({ path, said }: { path: string; said: object }) =>
      command('POST', `/people/${personId}/departures${path}`, said),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: peopleKey });
      onDone(t('membership:departures.done'));
    },
    onError: (error) => {
      if (error instanceof ApiFailure) setWrong(error.fields.map(({ path }) => path));
    },
  });
  return (
    <PartForm
      title={t('membership:departures.title')}
      submit={t('membership:departures.submit')}
      busy={record.isPending}
      error={record.error}
      form={form}
      onSubmit={(current) => {
        onDone(undefined);
        if (!choice) return setWrong(['what']);
        const { path, contract } = requests[choice];
        const said = check(contract, {
          ...readInputs(current, {}),
          kind: choice,
          startsOn: startsOn === 'invalid' ? startsOn : startsOn?.date,
        });
        if (said) record.mutate({ path, said });
      }}
    >
      <p>{t('membership:departures.explanation')}</p>
      <SelectField
        label={t('membership:departures.what')}
        name=""
        emptyOption={t('people:form.choose')}
        options={choices.map((value) => ({
          value,
          label: t(`membership:departures.choices.${value}`),
        }))}
        value={chosen}
        onChange={(event) => setChosen(event.target.value)}
        error={!choice && isWrong('what') ? t('membership:departures.whatMissing') : undefined}
      />
      {choice && choice !== 'mistake' && (
        <DateField
          label={t(`membership:departures.days.${choice}`)}
          defaultValue={{ date: today, precision: 'day' }}
          onChange={setStartsOn}
          hint={t('membership:departures.dayHint')}
          error={isWrong('startsOn') ? t('membership:departures.dayMissing') : undefined}
        />
      )}
      {choice && (
        <TextField
          label={t('membership:fields.reason')}
          name="reason"
          autoComplete="off"
          hint={t('membership:decisions.reasonHint')}
          error={isWrong('reason') ? t('membership:decisions.reasonWrong') : undefined}
        />
      )}
    </PartForm>
  );
}
