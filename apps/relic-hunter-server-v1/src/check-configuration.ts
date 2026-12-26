import { runApiProcessConfigurationCheck } from '@api-v1/src/runtime/check-api-process-configuration.ts';

import { readRelicHunterProcessConfiguration } from './read-relic-hunter-process-configuration.ts';

await runApiProcessConfigurationCheck(async () => (await readRelicHunterProcessConfiguration()).apiV1);
