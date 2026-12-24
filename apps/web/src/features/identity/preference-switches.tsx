import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Calendar } from '@wbssms/shared/calendar';
import { type ChangePreferencesRequest, Preferences } from '@wbssms/shared/preferences';
import { useTranslation } from 'react-i18next';
import { request } from '../../api.ts';
import { Choice } from '../../ui/choice.tsx';
import { LanguageChoice } from './language-choice.tsx';
import styles from './preference-switches.module.css';
import { isSignedIn, sessionQuery, useSession } from './session.ts';

export const savePreferences = (changes: ChangePreferencesRequest) =>
  request(Preferences, 'PATCH', '/preferences', changes);

/** The user's language and calendar. A choice applies as soon as the server has saved it. */
export function PreferenceSwitches({ look }: { look: 'plain' | 'onGreen' }) {
  const { t } = useTranslation();
  const { preferences } = useSession().user;
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: savePreferences,
    onSuccess: (saved) =>
      queryClient.setQueryData(sessionQuery.queryKey, (session) =>
        isSignedIn(session)
          ? { ...session, user: { ...session.user, preferences: saved } }
          : session,
      ),
  });

  // While it is being saved, the switch already shows the new choice.
  const shown = { ...preferences, ...(change.isPending && change.variables) };

  return (
    <div className={styles.switches}>
      <LanguageChoice
        look={look}
        value={shown.language}
        onChange={(language) => change.mutate({ language })}
      />
      <Choice
        look={look}
        label={t('preferences:calendar')}
        options={Calendar.options.map((calendar) => ({
          value: calendar,
          label: t(`preferences:calendars.${calendar}`),
        }))}
        value={shown.calendar}
        onChange={(calendar) => change.mutate({ calendar })}
      />
      {change.isError && <p role="alert">{t('preferences:failed')}</p>}
    </div>
  );
}
