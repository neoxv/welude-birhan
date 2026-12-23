/**
 * Lets a System Administrator back in when no other one can help: with a new password, unlocked,
 * and without two-step sign-in until they set it up again. It works for System Administrators only,
 * because everyone else can ask one.
 */
import { runAccountCommand } from './account-command.ts';

await runAccountCommand(async (accounts, credentials) =>
  (await accounts.restoreSystemAdministrator(credentials))
    ? {
        done: `${credentials.username} can sign in with the new password, and must then set up two-step sign-in again.`,
      }
    : {
        refused: `${credentials.username} is not an active System Administrator. Nothing was changed.`,
      },
);
