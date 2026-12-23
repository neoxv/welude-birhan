import { createApp } from './create-app.ts';
import { readConfig, usesTrialKey } from './platform/config.ts';
import { logUncaughtErrors } from './platform/safe-log.ts';

logUncaughtErrors();
const config = readConfig();
if (usesTrialKey(config)) {
  console.warn(
    'WARNING: ENCRYPTION_KEY is the public trial key, so encrypted values are not secret. Set a key of your own before anything real is entered. See .env.example.',
  );
}
const app = await createApp(config);
await app.listen(config.port);
console.log(`API listening on port ${config.port}`);
