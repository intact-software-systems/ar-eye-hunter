import { readFile } from 'node:fs/promises';

import type { ReadApiV1ConfigurationInput } from '../configuration/read-api-v1-configuration.ts';

/** What an API-v1 or game server process reads its configuration from: its environment and the API-v1 profiles. */
export function createApiProcessConfigurationInput(): ReadApiV1ConfigurationInput {
    return {
        environment: process.env,
        hardwareConcurrency: navigator.hardwareConcurrency,
        readTextFile: (url) => readFile(url, 'utf8'),
        defaultsUrl: new URL('../../resources/configuration/defaults-config.json', import.meta.url),
        profileUrls: {
            dev: new URL('../../resources/configuration/dev-config.json', import.meta.url),
            prod: new URL('../../resources/configuration/prod-config.json', import.meta.url),
            'prod-hardened': new URL('../../resources/configuration/prod-hardened-config.json', import.meta.url),
            'prod-in-memory': new URL('../../resources/configuration/prod-in-memory-config.json', import.meta.url)
        },
        staticClientsUrl: new URL('../../resources/authorised-clients.json', import.meta.url)
    };
}
