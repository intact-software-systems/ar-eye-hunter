import { reportApiV1Configuration } from './configuration/report-api-v1-configuration.ts';
import { readHostedApi } from './game/read-hosted-api.ts';
import { createApiProcessConfigurationInput } from './runtime/create-api-process-configuration-input.ts';
import { startConfiguredApi } from './runtime/start-configured-api.ts';

const { configuration, games } = await readHostedApi(createApiProcessConfigurationInput());
reportApiV1Configuration(configuration, console);
await startConfiguredApi(configuration, (api) => {
    for (const game of games) {
        game.install(api);
    }
});
console.log(`Server started on port ${configuration.http.port}. http://localhost:${configuration.http.port}/api/docs`);
