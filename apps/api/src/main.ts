import { createApp } from './create-app.ts';
import { readConfig } from './platform/config.ts';
import { logUncaughtErrors } from './platform/safe-log.ts';

logUncaughtErrors();
const config = readConfig();
const app = await createApp(config);
await app.listen(config.port);
console.log(`API listening on port ${config.port}`);
