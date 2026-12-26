import { runApiProcessConfigurationCheck } from '@api-v1/src/runtime/check-api-process-configuration.ts';

import { readArEyeHunterServerConfiguration } from './read-ar-eye-hunter-server-configuration.ts';

await runApiProcessConfigurationCheck(readArEyeHunterServerConfiguration);
