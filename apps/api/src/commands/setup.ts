/** Creates the first System Administrator, who then creates everyone else. */
import { runAccountCommand } from './account-command.ts';

await runAccountCommand(async (accounts, credentials) =>
  (await accounts.createFirstSystemAdministrator(credentials))
    ? { done: `Created the System Administrator ${credentials.username}. You can now sign in.` }
    : { refused: 'The system already has a System Administrator. Nothing was changed.' },
);
