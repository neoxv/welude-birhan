import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { dateInAddisAbaba } from '@wbssms/shared/calendar';
import { type CardCode, CardHolders, CardOfPerson } from '@wbssms/shared/cards';
import { useTranslation } from 'react-i18next';
import { request, saveFile } from '../../api.ts';
import { useDates } from '../../dates.ts';
import { peopleKey } from '../people/people.ts';

const cardsKey = [...peopleKey, 'cards'];

export const cardHoldersQuery = (sectionId: string) =>
  queryOptions({
    queryKey: [...cardsKey, 'section', sectionId],
    queryFn: () => request(CardHolders, 'GET', `/cards?sectionId=${encodeURIComponent(sectionId)}`),
  });

export const cardQuery = (personId: string) =>
  queryOptions({
    queryKey: [...cardsKey, 'person', personId],
    queryFn: () => request(CardOfPerson, 'GET', `/people/${personId}/card`),
  });

/** Something done to cards, after which the state of the codes is read again. */
export function useCardChange<T>(change: (value: T) => Promise<void>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSettled: () => queryClient.invalidateQueries({ queryKey: cardsKey }),
  });
}

/** Saves the PDF file with the cards of these people. */
export const usePrintCards = () =>
  useCardChange((personIds: string[]) => saveFile('POST', '/cards/print', { personIds }));

/** Says whether a code works. */
export function useCodeState(): (code: CardCode | null) => string {
  const { t } = useTranslation();
  const { showDate } = useDates();
  const dayOf = (instant: string) => showDate(dateInAddisAbaba(new Date(instant)));
  return (code) => {
    if (!code) return t('cards:states.none');
    return code.cancelledAt
      ? t('cards:states.cancelled', { date: dayOf(code.cancelledAt) })
      : t('cards:states.works', { date: dayOf(code.issuedAt) });
  };
}
