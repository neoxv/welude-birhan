import { createApp } from './create-app.ts';
import { readConfig, warnOfTrialSettings } from './platform/config.ts';
import { DailyJobs } from './platform/daily-jobs.ts';
import { logUncaughtErrors } from './platform/safe-log.ts';

logUncaughtErrors();
const config = readConfig();
warnOfTrialSettings(config);
const app = await createApp(config);
await app.listen(config.port);
console.log(`API listening on port ${config.port}`);
app.get(DailyJobs).start();
