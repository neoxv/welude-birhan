import { useQuery } from '@tanstack/react-query';
import type { PersonProfile } from '@wbssms/shared/people';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { command } from '../../api.ts';
import { Button } from '../../ui/button.tsx';
import { Facts } from '../../ui/facts.tsx';
import { Failure } from '../../ui/failure.tsx';
import { Notice } from '../../ui/notice.tsx';
import { PartForm } from '../../ui/part-form.tsx';
import { cardQuery, useCardChange, useCodeState, usePrintCards } from './cards.ts';

/** One person's Member Card: to print it, and to cancel it when it is lost. */
export function CardTab({ person }: { person: PersonProfile }) {
  const { t } = useTranslation();
  const stateOf = useCodeState();
  const { data, error, refetch } = useQuery(cardQuery(person.id));
  const [done, setDone] = useState<string>();
  const form = useRef<HTMLFormElement>(null);
  const print = usePrintCards();
  const cancel = useCardChange((codeId: string) =>
    command('POST', `/people/${person.id}/card/cancel`, { codeId }),
  );
  if (error) return <Failure error={error} onRetry={() => void refetch()} />;
  if (!data) return <p>{t('app:loading')}</p>;

  const { canPrint, code, otherCards } = data;
  const begin = () => {
    setDone(undefined);
    print.reset();
    cancel.reset();
  };
  return (
    <>
      <Notice>{done}</Notice>
      {cancel.error && <Failure error={cancel.error} />}
      {(canPrint || code) && <Facts framed facts={[[t('cards:code'), stateOf(code)]]} />}
      {otherCards > 0 && <p>{t('cards:person.otherCards', { count: otherCards })}</p>}
      {canPrint ? (
        <>
          <p>{t('cards:person.explanation')}</p>
          {print.error && <Failure error={print.error} />}
          <div>
            <Button
              look="main"
              busy={print.isPending}
              onClick={() => {
                begin();
                print.mutate([person.id], {
                  onSuccess: () => setDone(t('cards:printed', { count: 1 })),
                });
              }}
            >
              {t('cards:person.print')}
            </Button>
          </div>
          <p>{t('cards:secret')}</p>
        </>
      ) : (
        <p>{t('cards:person.noCard')}</p>
      )}
      {code && !code.cancelledAt && (
        <PartForm
          key={code.id}
          title={t('cards:person.lost')}
          submit={t('cards:person.cancel')}
          busy={cancel.isPending}
          // Shown above, because this form is gone once the code is known to be cancelled.
          error={null}
          form={form}
          onSubmit={() => {
            begin();
            cancel.mutate(code.id, { onSuccess: () => setDone(t('cards:person.cancelled')) });
          }}
        >
          <p>{t('cards:person.lostExplanation')}</p>
        </PartForm>
      )}
    </>
  );
}
