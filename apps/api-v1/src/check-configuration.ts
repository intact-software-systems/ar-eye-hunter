import { readHostedApi } from './game/read-hosted-api.ts';
import { runApiProcessConfigurationCheck } from './runtime/check-api-process-configuration.ts';
import { createApiProcessConfigurationInput } from './runtime/create-api-process-configuration-input.ts';

await runApiProcessConfigurationCheck(
    async () => (await readHostedApi(createApiProcessConfigurationInput())).configuration
);
