import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

import {
    readFullStackRelayedApiPort,
    toFullStackApiListenBaseUrl
} from '../../../apps/rallar-black-box/playwright-full-stack-api-listen-address.ts';
import { createDefaultFullStackApiV1WebServer } from '../../../apps/rallar-black-box/playwright-full-stack-api-server.ts';

const CONFIG_LOADER_TEST_TIMEOUT_MS = 30_000;
const ADVERTISED = { apiBaseUrl: 'http://localhost:18080', spaBaseUrl: 'http://localhost:5177', environment: {} };

/** The primary API server the full-stack configuration starts under the given variables. */
function readConfiguredApiServer(environment: NodeJS.ProcessEnv): Readonly<{ url: string; command: string; }> {
    const result = spawnSync(process.execPath, [
        '--import',
        'tsx',
        '--input-type=module',
        '--eval',
        `import config from './apps/rallar-black-box/playwright.full-stack.config.ts';
         const { url, command } = config.webServer[0];
         process.stdout.write(JSON.stringify({ url, command }));`
    ], {
        encoding: 'utf8',
        env: {
            ...process.env,
            CI: '1',
            RALLAR_BLACK_BOX_FULL_STACK: '1',
            RALLAR_BLACK_BOX_API_MODE: 'memory',
            RALLAR_BLACK_BOX_LIVE_RTC_CLUSTER: '0',
            VITE_RALLAR_API_BASE_URL: 'http://localhost:18080',
            VITE_RALLAR_SPA_BASE_URL: 'http://localhost:5177',
            ...environment
        }
    });
    if (result.status !== 0) {
        throw new Error(result.stderr);
    }
    return JSON.parse(result.stdout);
}

describe('the port the full-stack API listens on', () => {
    it.each(['memory', 'postgres'] as const)('is the advertised port when none is named (%s)', (mode) => {
        const server = createDefaultFullStackApiV1WebServer({ ...ADVERTISED, mode });

        expect(server.url).toBe('http://localhost:18080/api/config');
        expect(server.command).toContain(' PORT=18080 RALLAR_API_BASE_URL=http://localhost:18080 ');
        expect(createDefaultFullStackApiV1WebServer({ ...ADVERTISED, mode, apiListenPort: 18_080 })).toEqual(server);
    });

    it.each(['memory', 'postgres'] as const)(
        'moves only the listening port, the replica link port beside it and the readiness probe when one is named (%s)',
        (mode) => {
            const advertised = createDefaultFullStackApiV1WebServer({ ...ADVERTISED, mode });

            const relayed = createDefaultFullStackApiV1WebServer({ ...ADVERTISED, mode, apiListenPort: 18_081 });

            expect(relayed).toEqual({
                ...advertised,
                url: 'http://localhost:18081/api/config',
                command: advertised.command.replace(' tmp/full-stack-api 18080)', ' tmp/full-stack-api 18081)').replace(' PORT=18080 ', ' PORT=18081 ')
            });
            expect(relayed.command).toContain('RALLAR_API_BASE_URL=http://localhost:18080 ');
            expect(relayed.command).toContain('RALLAR_WS_BASE_URL=ws://localhost:18080 ');
            expect(relayed.command).toContain('CORS_ORIGINS=\'http://localhost:5177,http://127.0.0.1:5177\' ');
        }
    );

    it.each([
        ['http://localhost:18080', 18_080, 'http://localhost:18080'],
        ['http://localhost:18080/', 18_080, 'http://localhost:18080/'],
        ['http://localhost:18080/', 18_081, 'http://localhost:18081'],
        ['http://localhost:18080', 18_081, 'http://localhost:18081'],
        ['http://127.0.0.1', 80, 'http://127.0.0.1'],
        ['http://127.0.0.1', 8081, 'http://127.0.0.1:8081'],
        ['https://localhost', 443, 'https://localhost'],
        ['https://localhost', 8443, 'https://localhost:8443']
    ])('answers for %s on port %i at %s', (apiBaseUrl, apiListenPort, listenBaseUrl) => {
        expect(toFullStackApiListenBaseUrl(apiBaseUrl, apiListenPort)).toBe(listenBaseUrl);
    });

    it('reads the relayed API port from the lane variable, and none when it is unset or blank', () => {
        expect(readFullStackRelayedApiPort({})).toBeUndefined();
        expect(readFullStackRelayedApiPort({ RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT: ' ' })).toBeUndefined();
        expect(readFullStackRelayedApiPort({ RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT: '18081' })).toBe(18_081);
    });

    it('refuses a value that is no port before any server starts', () => {
        expect(() => readFullStackRelayedApiPort({ RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT: 'relay' })).toThrow(
            new RangeError(
                'RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT=relay is not accepted; accepted values: a port from 1 to 65535.'
            )
        );
    });

    it('starts the configured API on the relayed port and leaves it where it was without the variable', () => {
        const advertised = readConfiguredApiServer({ RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT: '' });

        const relayed = readConfiguredApiServer({ RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT: '18081' });

        expect(advertised.url).toBe('http://localhost:18080/api/config');
        expect(advertised.command).toContain(' PORT=18080 RALLAR_API_BASE_URL=http://localhost:18080 ');
        expect(relayed).toEqual({
            url: 'http://localhost:18081/api/config',
            command: advertised.command.replace(' PORT=18080 ', ' PORT=18081 ')
        });
    }, CONFIG_LOADER_TEST_TIMEOUT_MS);
});
