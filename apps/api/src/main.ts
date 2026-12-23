import { createApp } from './create-app.ts';
import { readConfig, warnOfTrialKey } from './platform/config.ts';
import { logUncaughtErrors } from './platform/safe-log.ts';

logUncaughtErrors();
const config = readConfig();
warnOfTrialKey(config);
const app = await createApp(config);
await app.listen(config.port);
console.log(`API listening on port ${config.port}`);
