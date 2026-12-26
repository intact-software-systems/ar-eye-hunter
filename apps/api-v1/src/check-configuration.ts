import { readApiV1Configuration } from './configuration/read-api-v1-configuration.ts';
import { runApiProcessConfigurationCheck } from './runtime/check-api-process-configuration.ts';
import { createApiProcessConfigurationInput } from './runtime/create-api-process-configuration-input.ts';

await runApiProcessConfigurationCheck(
    async () => await readApiV1Configuration(createApiProcessConfigurationInput())
);
