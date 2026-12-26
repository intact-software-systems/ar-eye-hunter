import { createApiProcessConfigurationInput } from '@api-v1/src/runtime/create-api-process-configuration-input.ts';

import {
    readRelicHunterServerConfiguration,
    type RelicHunterServerConfiguration
} from './relic-hunter-server-configuration.ts';

/** The server's configuration as this process's environment and the two servers' profiles give it. */
export async function readRelicHunterProcessConfiguration(): Promise<RelicHunterServerConfiguration> {
    return await readRelicHunterServerConfiguration({
        ...createApiProcessConfigurationInput(),
        relicDefaultsUrl: new URL('../resources/configuration/defaults-config.json', import.meta.url),
        relicProfileUrls: {
            prod: new URL('../resources/configuration/prod-config.json', import.meta.url),
            'prod-hardened': new URL('../resources/configuration/prod-hardened-config.json', import.meta.url)
        }
    });
}
