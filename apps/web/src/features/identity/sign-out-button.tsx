import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ApiFailure, command } from '../../api.ts';
import { Button } from '../../ui/button.tsx';

export function SignOutButton({ look }: { look: 'plain' | 'onGreen' }) {
  const { t } = useTranslation();
  const signOut = useMutation({
    mutationFn: async () => {
      try {
        await command('DELETE', '/session');
      } catch (error) {
        // A session that has already ended is what the user wanted.
        if (!(error instanceof ApiFailure && error.status === 401)) throw error;
      }
    },
    // Loading the page anew leaves nothing of what this user saw in the browser's memory.
    onSuccess: () => window.location.assign('/login'),
  });
  return (
    <Button look={look} busy={signOut.isPending} onClick={() => signOut.mutate()}>
      {signOut.isError ? t('identity:signOut.failed') : t('identity:signOut.action')}
    </Button>
  );
}
