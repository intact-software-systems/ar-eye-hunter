import { createApiV1ProcessConfigurationInput } from './configuration/create-api-v1-process-configuration-input.ts';
import { readApiV1Configuration } from './configuration/read-api-v1-configuration.ts';
import { runApiProcessConfigurationCheck } from './runtime/check-api-process-configuration.ts';

await runApiProcessConfigurationCheck(
    async () => await readApiV1Configuration(createApiV1ProcessConfigurationInput())
);
