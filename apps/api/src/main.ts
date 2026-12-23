import { createApp } from './create-app.ts';
import { readConfig } from './platform/config.ts';

const config = readConfig();
const app = await createApp(config);
await app.listen(config.port);
console.log(`API listening on port ${config.port}`);
