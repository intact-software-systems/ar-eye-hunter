import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { API_MUTATION_COMPLETION_WAIT_MAX_ELAPSED_MS } from '@shared/api/mutation/api-mutation-completion-wait-max-elapsed-ms.ts';

import { ApiV1ConfigurationError } from '../../src/configuration/api-v1-configuration-error.ts';
import type { ApiV1Configuration } from '../../src/configuration/api-v1-configuration.ts';
import type { ApiV1ConfigurationSourceValue } from '../../src/configuration/decode-api-v1-configuration-source.ts';
import {
    readApiV1Configuration,
    toApiV1ConfigurationStartupSummary,
    type ReadApiV1ConfigurationInput
} from '../../src/configuration/read-api-v1-configuration.ts';
import { reportApiV1Configuration } from '../../src/configuration/report-api-v1-configuration.ts';
import { toApiV1PublicConfiguration } from '../../src/configuration/to-api-v1-public-configuration.ts';
import { toApiAppInboxServiceOptions } from '../../src/services/timing-service.ts';
import {
    CONFIGURATION_SECRET_SENTINELS,
    REPLICA_LINK_ENVIRONMENT,
    validConfigurationDefaultsSource,
    validConfigurationEnvironment,
    validConfigurationProfileSource,
    validConfigurationStaticClientsSource
} from './api-v1-configuration-test-fixture.ts';

const DEFAULTS_URL = new URL('../../resources/configuration/defaults-config.json', import.meta.url);
const DEV_URL = new URL('../../resources/configuration/dev-config.json', import.meta.url);
const PROD_URL = new URL('../../resources/configuration/prod-config.json', import.meta.url);
const PROD_HARDENED_URL = new URL(
    '../../resources/configuration/prod-hardened-config.json',
    import.meta.url
);
const PROD_IN_MEMORY_URL = new URL(
    '../../resources/configuration/prod-in-memory-config.json',
    import.meta.url
);
const STATIC_CLIENTS_URL = new URL('../../resources/authorised-clients.json', import.meta.url);

test('the configured node clock reaches public configuration only when explicitly named', async () => {
    const environment = validConfigurationEnvironment();
    const ordinary = await readApiV1Configuration(readerInput(environment));
    assert.equal(Object.hasOwn(toApiV1PublicConfiguration(ordinary.publicApi), 'clockPeerId'), false);

    const named = await readApiV1Configuration(readerInput({ ...environment, RALLAR_SERVER_CLOCK_PEER_ID: 'node-a' }));
    assert.equal(toApiV1PublicConfiguration(named.publicApi).clockPeerId, 'node-a');
    const error = await captureConfigurationError(readerInput({ ...environment, RALLAR_SERVER_CLOCK_PEER_ID: ' ' }));
    assert.ok(error.issues.some((issue) => issue.path === 'publicApi.clockPeerId'));
});

test('configuration reader carries selected phase timing through AppInbox service options', async () => {
    for (const selection of [{ raw: 'false', expectedPhase: false }, { raw: 'true', expectedPhase: true }]) {
        const configuration = await readApiV1Configuration(readerInput({
            ...validConfigurationEnvironment('prod-in-memory'),
            RALLAR_TIMING_LOGS: 'true',
            RALLAR_APP_INBOX_PHASE_TIMING: selection.raw
        }));
        assert.deepEqual({
            timingLogs: configuration.observability.timingLogs,
            decodedPhase: configuration.appInbox.phaseTiming,
            appInboxOptionPhase: toApiAppInboxServiceOptions(configuration.appInbox).phaseTiming
        }, {
            timingLogs: true,
            decodedPhase: selection.expectedPhase,
            appInboxOptionPhase: selection.expectedPhase
        });
    }
});

test('production origins are deployment-owned and hardened startup requires an explicit HTTPS allowlist', async () => {
    for (const profile of ['prod', 'prod-in-memory'] as const) {
        const configuration = await readApiV1Configuration(readerInput(validConfigurationEnvironment(profile)));
        assert.deepEqual(configuration.http.corsOrigins, []);
    }
    const environment = validConfigurationEnvironment('prod-hardened');
    delete environment.CORS_ORIGINS;
    const error = await captureConfigurationError(readerInput(environment));
    assert.ok(error.issues.some((issue) => issue.path === 'http.corsOrigins'));
    const configured = await readApiV1Configuration(readerInput({ ...environment, CORS_ORIGINS: 'https://browser.example.test' }));
    assert.deepEqual(configured.http.corsOrigins, ['https://browser.example.test']);
});

test('configuration reader selects only absent or exact canonical profiles', async () => {
    const absentEnvironment = validConfigurationEnvironment();
    delete absentEnvironment.RALLAR_API_CONFIGURATION_PROFILE;
    assert.equal(
        (await readApiV1Configuration(readerInput(absentEnvironment))).profile.name,
        'dev'
    );

    for (const profile of ['dev', 'prod', 'prod-hardened', 'prod-in-memory'] as const) {
        const configuration = await readApiV1Configuration(
            readerInput(validConfigurationEnvironment(profile))
        );
        assert.equal(configuration.profile.name, profile);
    }

    const rejected: readonly Record<string, string>[] = [
        { RALLAR_API_CONFIGURATION_PROFILE: 'production' },
        { RALLAR_API_CONFIGURATION_PROFILE: 'Prod' },
        { RALLAR_API_CONFIGURATION_PROFILE: '' },
        { RALLAR_API_CONFIGURATION_PROFILE: ' dev ' }
    ];
    for (const values of rejected) {
        const error = await captureConfigurationError(
            readerInput({ ...validConfigurationEnvironment(), ...values })
        );
        assert.equal(error.issues.some((issue) => issue.code === 'invalid-profile-selector'), true);
    }
});

test('configuration reader bounds password derivations by the host cores minus one unless the environment names a bound', async () => {
    const fromHost = await readApiV1Configuration(readerInput(validConfigurationEnvironment(), 4));
    assert.equal(fromHost.authentication.maxConcurrentPasswordDerivations, 3);

    const singleCore = await readApiV1Configuration(readerInput(validConfigurationEnvironment(), 1));
    assert.equal(singleCore.authentication.maxConcurrentPasswordDerivations, 1);

    const fromEnvironment = await readApiV1Configuration(readerInput({
        ...validConfigurationEnvironment(),
        RALLAR_AUTH_MAX_CONCURRENT_PASSWORD_DERIVATIONS: '7'
    }, 4));
    assert.equal(fromEnvironment.authentication.maxConcurrentPasswordDerivations, 7);
    assert.equal(
        fromEnvironment.profile.appliedEnvironmentOverrideNames.includes(
            'RALLAR_AUTH_MAX_CONCURRENT_PASSWORD_DERIVATIONS'
        ),
        true
    );
});

test('configuration reader rejects a password derivation bound below one', async () => {
    const error = await captureConfigurationError(readerInput({
        ...validConfigurationEnvironment(),
        RALLAR_AUTH_MAX_CONCURRENT_PASSWORD_DERIVATIONS: '0'
    }, 4));

    assert.equal(error.issues.some((issue) => issue.path === 'authentication.maxConcurrentPasswordDerivations'), true);
});

test('configuration reader keeps 512 current group snapshots unless the environment names a cap', async () => {
    const fromDefaults = await readApiV1Configuration(readerInput(validConfigurationEnvironment()));
    assert.equal(fromDefaults.group.currentSnapshotCacheMaxEntries, 512);

    const fromEnvironment = await readApiV1Configuration(readerInput({
        ...validConfigurationEnvironment(),
        RALLAR_GROUP_CURRENT_SNAPSHOT_CACHE_MAX_ENTRIES: '32'
    }));
    assert.equal(fromEnvironment.group.currentSnapshotCacheMaxEntries, 32);
    assert.equal(
        fromEnvironment.profile.appliedEnvironmentOverrideNames.includes(
            'RALLAR_GROUP_CURRENT_SNAPSHOT_CACHE_MAX_ENTRIES'
        ),
        true
    );
});

test('configuration reader defaults room-owned data bindings to an explicit empty catalog', async () => {
    const environment = validConfigurationEnvironment('prod-in-memory');
    delete environment.RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON;

    const configuration = await readApiV1Configuration(readerInput(environment));

    assert.deepEqual(configuration.group.roomOwnedAppDataBindings, []);
    assert.equal(
        configuration.profile.appliedEnvironmentOverrideNames.includes(
            'RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON'
        ),
        false
    );
});

test('configuration reader keeps production hardening profile-owned', async () => {
    const environment = {
        ...validConfigurationEnvironment('prod'),
        RALLAR_PRODUCTION_HARDENING: '1'
    };

    const configuration = await readApiV1Configuration(readerInput(environment));

    assert.equal(configuration.profile.productionHardening, false);
    assert.equal(
        configuration.profile.appliedEnvironmentOverrideNames.includes(
            'RALLAR_PRODUCTION_HARDENING'
        ),
        false
    );
});

test('configuration reader applies exact leaf precedence and ignores unrelated environment', async () => {
    const environment = {
        ...validConfigurationEnvironment(),
        AUTH_ADMIN_CLIENT_IDS: 'zeta,admin',
        CORS_ORIGINS: 'http://localhost:5176,http://localhost:5173',
        PORT: '9090',
        RALLAR_BLACK_BOX_PGLITE_SNAPSHOT_DIR: '/tmp/rallar-evidence',
        UNRELATED_PLATFORM_SETTING: 'ignored'
    };
    const configuration = await readApiV1Configuration(readerInput(environment));

    assert.equal(configuration.http.port, 9090);
    assert.deepEqual(configuration.http.corsOrigins, [
        'http://localhost:5173',
        'http://localhost:5176'
    ]);
    assert.deepEqual(configuration.authentication.adminClientIds, ['admin', 'zeta']);
    assert.deepEqual(configuration.blackBox.pgliteEvidence, {
        mode: 'directory',
        directory: '/tmp/rallar-evidence',
        pollIntervalMs: 25
    });
    assert.equal(
        configuration.authentication.credentialSecret,
        CONFIGURATION_SECRET_SENTINELS.authenticationCredentialSecret
    );
    assert.deepEqual(configuration.profile.appliedEnvironmentOverrideNames, [
        'AUTH_ADMIN_CLIENT_IDS',
        'CORS_ORIGINS',
        'PORT',
        'RALLAR_BLACK_BOX_PGLITE_SNAPSHOT_DIR',
        'RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON'
    ]);

    const invalidPortError = await captureConfigurationError(
        readerInput({ ...validConfigurationEnvironment(), PORT: 'not-an-integer' })
    );
    assert.equal(
        invalidPortError.issues.some((issue) => issue.environmentName === 'PORT' && issue.code === 'invalid-integer'),
        true
    );
});

test('configuration reader loads the bundled logins for local work and accepts none in production', async () => {
    let staticClientReads = 0;
    const devInput = readerInput(validConfigurationEnvironment());
    const configuration = await readApiV1Configuration({
        ...devInput,
        readTextFile: async (url) => {
            if (url.href === STATIC_CLIENTS_URL.href) {
                staticClientReads += 1;
            }
            return await devInput.readTextFile(url);
        }
    });
    assert.equal(staticClientReads, 1);
    assert.deepEqual(
        configuration.authentication.staticClients.map((client) => client.clientId),
        ['admin', 'user', 'guest', 'test', 'test2', 'alice', 'bob', 'charlie']
    );

    const prodConfiguration = await readApiV1Configuration(
        readerInput(validConfigurationEnvironment('prod'))
    );
    assert.equal(prodConfiguration.profile.productionHardening, false);
    assert.equal(prodConfiguration.authentication.registrationMode, 'invitation');
    assert.equal(prodConfiguration.authentication.staticClientsMode, 'disabled');
    assert.deepEqual(prodConfiguration.authentication.staticClients, []);

    const hardenedConfiguration = await readApiV1Configuration(
        readerInput(validConfigurationEnvironment('prod-hardened'))
    );
    assert.equal(hardenedConfiguration.profile.productionHardening, true);
    assert.equal(hardenedConfiguration.authentication.registrationMode, 'admin');
    assert.equal(hardenedConfiguration.authentication.staticClientsMode, 'disabled');
    assert.deepEqual(hardenedConfiguration.authentication.staticClients, []);
});

test('production starts without an administrator and takes the one the environment names', async () => {
    const { AUTH_ADMIN_CLIENT_IDS: _named, ...unnamed } = validConfigurationEnvironment('prod');
    assert.deepEqual((await readApiV1Configuration(readerInput(unnamed))).authentication.adminClientIds, []);

    const configuration = await readApiV1Configuration(readerInput({ ...unnamed, AUTH_ADMIN_CLIENT_IDS: 'client-7' }));
    assert.deepEqual(configuration.authentication.adminClientIds, ['client-7']);
});

test('production is closed to new accounts until the environment holds a usable invitation code', async () => {
    const environment = validConfigurationEnvironment('prod');
    const read = (code: string) => readerInput({ ...environment, AUTH_REGISTRATION_INVITATION_CODE: code });
    const report = (configuration: ApiV1Configuration) => {
        const lines: string[] = [];
        reportApiV1Configuration(configuration, {
            log: (line: string) => lines.push(line),
            warn: (line: string) => lines.push(line)
        });
        return lines.join('\n');
    };
    const closed = await readApiV1Configuration(readerInput(environment));
    assert.equal(closed.authentication.registrationInvitationCode, null);
    assert.equal(report(closed).includes('"registration-closed"'), true);

    const configured = await readApiV1Configuration(read('summer-party-2027'));
    assert.equal(configured.authentication.registrationInvitationCode, 'summer-party-2027');
    assert.equal(report(configured).includes('registration-closed'), false);
    assert.equal(report(configured).includes('summer-party-2027'), false);

    for (const unusable of ['', 'short-code', 'summer party 2027', 'summer#party&2027']) {
        const error = await captureConfigurationError(read(unusable));
        assert.deepEqual(
            error.issues.map((issue) => issue.environmentName),
            ['AUTH_REGISTRATION_INVITATION_CODE'],
            unusable
        );
        assert.equal(unusable !== '' && JSON.stringify([error.message, error.issues]).includes(unusable), false);
    }
});

test('convenient production keeps bundled users outside privileged identity lists', async () => {
    for (
        const [environmentName, clientId] of [
            ['AUTH_ADMIN_CLIENT_IDS', 'alice'],
            ['RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS', 'bob']
        ] as const
    ) {
        const environment = {
            ...validConfigurationEnvironment('prod'),
            [environmentName]: clientId
        };
        const error = await captureConfigurationError(readerInput(environment));

        assert.equal(
            error.issues.some((issue) => issue.code === 'production-demo-privilege-overlap'),
            true,
            environmentName
        );
    }
});

test('convenient production requires an operator allowlist when token issuance is enabled', async () => {
    const environment = validConfigurationEnvironment('prod');
    delete environment.RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS;

    const error = await captureConfigurationError(readerInput(environment));

    assert.equal(
        error.issues.some((issue) => issue.code === 'production-operator-allowlist-required'),
        true
    );
});

test('configuration reader preserves ordered arrays and isolates the frozen snapshot', async () => {
    const defaults = validConfigurationDefaultsSource();
    const profile = validConfigurationProfileSource();
    const staticClients = validConfigurationStaticClientsSource().map((value) => structuredClone(value));
    const sources = new Map<string, ApiV1ConfigurationSourceValue>([
        [DEFAULTS_URL.href, defaults],
        [DEV_URL.href, profile],
        [PROD_URL.href, profile],
        [PROD_HARDENED_URL.href, profile],
        [PROD_IN_MEMORY_URL.href, profile],
        [STATIC_CLIENTS_URL.href, staticClients]
    ]);
    const environmentValues = validConfigurationEnvironment();
    environmentValues.AUTH_ADMIN_CLIENT_IDS = 'zeta,admin';
    const configuration = await readApiV1Configuration({
        ...readerInput(environmentValues),
        readTextFile: (url) => Promise.resolve(JSON.stringify(sources.get(url.href)))
    });

    if (defaults.http === null || typeof defaults.http !== 'object' || Array.isArray(defaults.http)) {
        throw new Error('Configuration fixture HTTP source must be an object.');
    }
    Reflect.set(defaults.http, 'port', 1234);
    environmentValues.AUTH_ADMIN_CLIENT_IDS = 'mutated';
    const staticClient = staticClients[0];
    if (staticClient === null || typeof staticClient !== 'object' || Array.isArray(staticClient)) {
        throw new Error('Configuration fixture static client must be an object.');
    }
    Reflect.set(staticClient, 'clientId', 'mutated');

    assert.equal(configuration.http.port, 8080);
    assert.deepEqual(configuration.authentication.adminClientIds, ['admin', 'zeta']);
    assert.deepEqual(
        configuration.authentication.staticClients.map((client) => client.clientId),
        ['admin', 'alice']
    );
    assertRecursivelyFrozen(configuration);
});

test('configuration startup summary is useful and contains no secret-derived data', async () => {
    const configuration = await readApiV1Configuration(
        readerInput(validConfigurationEnvironment('prod'))
    );
    const summary = toApiV1ConfigurationStartupSummary(configuration);

    assert.deepEqual(summary, {
        profile: 'prod',
        productionHardening: false,
        databaseMode: 'postgres',
        databasePubSub: 'postgres',
        iceMode: 'metered',
        publicApi: {
            apiBaseUrl: 'https://api.rallar.intactss.com',
            wsBaseUrl: 'wss://api.rallar.intactss.com',
            rtcReplacedLayoutOverlapMs: 15_000
        },
        corsOrigins: [],
        workerCategories: {
            apiQueue: 'enabled',
            rtcTopologyReplay: 'enabled'
        },
        applicationPool: { maxConnections: 5 },
        appInbox: { newLaneConcurrency: 4, newLaneHeldRows: 16 },
        holderLossDetectionMs: 126_000,
        topologyPlanning: { rttReplanMinimumLayoutAgeMs: 15_000 },
        appliedEnvironmentOverrideNames: [
            'AUTH_ADMIN_CLIENT_IDS',
            'METERED_APP_NAME',
            'METERED_REGION',
            'RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS',
            ...Object.keys(REPLICA_LINK_ENVIRONMENT).sort(),
            'RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON'
        ]
    });
    const rendered = JSON.stringify(summary);
    for (const secret of Object.values(CONFIGURATION_SECRET_SENTINELS)) {
        assert.equal(rendered.includes(secret), false);
    }
    assert.equal(rendered.includes('credentialSecret'), false);
    assert.equal(rendered.includes('databaseUrl'), false);
    assert.equal(rendered.includes('fingerprint'), false);
    assert.equal(rendered.includes('length'), false);
});

test('configuration startup summary names the replaced-layout overlap the server started with', async () => {
    const configuration = await readApiV1Configuration(
        readerInput(validConfigurationEnvironment('prod'))
    );
    const withoutOverlap = toApiV1ConfigurationStartupSummary({
        ...configuration,
        publicApi: { ...configuration.publicApi, rtcReplacedLayoutOverlapMs: 0 }
    });

    assert.equal(withoutOverlap.publicApi.rtcReplacedLayoutOverlapMs, 0);
    assert.equal(toApiV1ConfigurationStartupSummary(configuration).publicApi.rtcReplacedLayoutOverlapMs, 15_000);
});

test('ICE request input overrides defaults and profile without changing window or cache and remains frozen', async () => {
    const environment = { ...validConfigurationEnvironment('prod-in-memory'), RALLAR_ICE_RATE_LIMIT_REQUESTS: '101' };
    const input = readerInput(environment);
    const configuration = await readApiV1Configuration({
        ...input,
        readTextFile: async function readIceOverrideConfigurationResource (url) {
            const source: unknown = JSON.parse(await input.readTextFile(url));
            if (url.href === PROD_IN_MEMORY_URL.href) {
                if (source === null || typeof source !== 'object' || Array.isArray(source)) {
                    throw new Error('Configuration resource must be a JSON object.');
                }
                Reflect.set(source, 'ice', { mode: 'local', rateLimit: { requests: 37 } });
            }
            return JSON.stringify(source);
        }
    });
    assert.deepEqual(configuration.ice.rateLimit, { requests: 101, windowMs: 60_000 });
    assert.equal(configuration.ice.cacheTtlMs, 300_000);
    assertRecursivelyFrozen(configuration);
    assert.equal(configuration.profile.appliedEnvironmentOverrideNames.includes('RALLAR_ICE_RATE_LIMIT_REQUESTS'), true);
    const summary = toApiV1ConfigurationStartupSummary(configuration);
    assert.equal(summary.appliedEnvironmentOverrideNames.includes('RALLAR_ICE_RATE_LIMIT_REQUESTS'), true);
    for (const secret of Object.values(CONFIGURATION_SECRET_SENTINELS)) {
        assert.equal(JSON.stringify(summary).includes(secret), false);
    }
});

test('ICE request input rejects malformed and nonpositive integers with safe source diagnostics', async () => {
    for (const value of ['', 'malformed-input-sentinel', '0', '-1', '1.5', 'Infinity', 'NaN']) {
        const error = await captureConfigurationError(readerInput({
            ...validConfigurationEnvironment('prod-in-memory'),
            RALLAR_ICE_RATE_LIMIT_REQUESTS: value
        }));
        assert.equal(
            error.issues.some((issue) =>
                issue.path === 'ice.rateLimit.requests' && issue.environmentName === 'RALLAR_ICE_RATE_LIMIT_REQUESTS' && issue.source === 'environment'
            ),
            true
        );
        assert.equal(error.message.includes('malformed-input-sentinel'), false);
        for (const secret of Object.values(CONFIGURATION_SECRET_SENTINELS)) {
            assert.equal(error.message.includes(secret), false);
        }
    }
});

test('single-process prod-in-memory polls AppInbox completion only as a five-second fallback to the same-process notice', async () => {
    for (const profile of ['dev', 'prod', 'prod-hardened', 'prod-in-memory'] as const) {
        const configuration = await readApiV1Configuration(readerInput(validConfigurationEnvironment(profile)));
        assert.deepEqual(configuration.appInbox.completionWait, {
            maxElapsedMs: API_MUTATION_COMPLETION_WAIT_MAX_ELAPSED_MS,
            retryIntervalMs: 250,
            maxRetryIntervalMs: profile === 'prod-in-memory' ? 5_000 : 1_000,
            jitterRatio: 0.1
        });
    }
});

test('all committed profiles preserve the default finite ICE admission policy', async () => {
    for (const profile of ['dev', 'prod', 'prod-hardened', 'prod-in-memory'] as const) {
        const configuration = await readApiV1Configuration(readerInput(validConfigurationEnvironment(profile)));
        assert.deepEqual(configuration.ice.rateLimit, { requests: 20, windowMs: 60_000 });
        assert.equal(configuration.ice.cacheTtlMs, 300_000);
    }
});

test('each profile renews a two-minute lease every ten seconds', async () => {
    for (const profile of ['dev', 'prod', 'prod-hardened', 'prod-in-memory'] as const) {
        const configuration = await readApiV1Configuration(readerInput(validConfigurationEnvironment(profile)));
        assert.equal(configuration.topology.delivery.leaseDurationMs, 120_000, profile);
        assert.equal(configuration.topology.delivery.heartbeatIntervalMs, 10_000, profile);
    }
});

test('every committed profile gives the application pool five connections and the listener one', async () => {
    for (const profile of ['dev', 'prod', 'prod-hardened', 'prod-in-memory'] as const) {
        const configuration = await readApiV1Configuration(readerInput(validConfigurationEnvironment(profile)));
        assert.equal(configuration.database.applicationPool.maxConnections, 5, profile);
        assert.equal(configuration.database.applicationPool.statementTimeoutMs, 20_000, profile);
        assert.equal(configuration.database.applicationPool.idleInTransactionTimeoutMs, 10_000, profile);
        assert.equal(configuration.database.listenerPool.maxConnections, 1, profile);
    }
});

test('every committed profile runs four AppInbox context heads together unless the environment selects another bound (D296)', async () => {
    for (const profile of ['dev', 'prod', 'prod-hardened', 'prod-in-memory'] as const) {
        const configuration = await readApiV1Configuration(readerInput(validConfigurationEnvironment(profile)));
        assert.equal(configuration.appInbox.newLaneConcurrency, 4, profile);
    }
    const selected = await readApiV1Configuration(readerInput({
        ...validConfigurationEnvironment('prod-in-memory'),
        RALLAR_APP_INBOX_NEW_LANE_CONCURRENCY: '1'
    }));
    assert.equal(selected.appInbox.newLaneConcurrency, 1);
    for (const outOfRange of ['0', '9']) {
        const error = await captureConfigurationError(readerInput({
            ...validConfigurationEnvironment(),
            RALLAR_APP_INBOX_NEW_LANE_CONCURRENCY: outOfRange
        }, 4));
        assert.equal(error.issues.some((issue) => issue.path === 'appInbox.newLaneConcurrency'), true, outOfRange);
    }
});

test('every committed profile holds sixteen AppInbox flight rows unless the environment selects another bound', async () => {
    for (const profile of ['dev', 'prod', 'prod-hardened', 'prod-in-memory'] as const) {
        const configuration = await readApiV1Configuration(readerInput(validConfigurationEnvironment(profile)));
        assert.equal(configuration.appInbox.newLaneHeldRows, 16, profile);
    }
    const selected = await readApiV1Configuration(readerInput({
        ...validConfigurationEnvironment('prod-in-memory'),
        RALLAR_APP_INBOX_NEW_LANE_HELD_ROWS: '32'
    }));
    assert.equal(selected.appInbox.newLaneHeldRows, 32);
    for (const outOfRange of ['3', '65']) {
        const error = await captureConfigurationError(readerInput({
            ...validConfigurationEnvironment(),
            RALLAR_APP_INBOX_NEW_LANE_HELD_ROWS: outOfRange
        }, 4));
        assert.equal(error.issues.some((issue) => issue.path === 'appInbox.newLaneHeldRows'), true, outOfRange);
    }
});

test('the environment selects the RTT replan minimum layout age within its range', async () => {
    const selected = await readApiV1Configuration(readerInput({
        ...validConfigurationEnvironment('prod-in-memory'),
        RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS: '0'
    }));
    assert.equal(selected.topology.planning.rttReplanMinimumLayoutAgeMs, 0);
    for (const outOfRange of ['-1', '120001']) {
        const error = await captureConfigurationError(readerInput({
            ...validConfigurationEnvironment(),
            RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS: outOfRange
        }));
        assert.equal(
            error.issues.some((issue) => issue.path === 'topology.planning.rttReplanMinimumLayoutAgeMs'),
            true,
            outOfRange
        );
    }
});

test('every committed profile samples the API heap every thirty seconds while timing logs are on', async () => {
    for (const profile of ['dev', 'prod', 'prod-hardened', 'prod-in-memory'] as const) {
        const configuration = await readApiV1Configuration(readerInput(validConfigurationEnvironment(profile)));
        assert.equal(configuration.observability.heapSampleIntervalMs, 30_000, profile);
    }
});

test('every committed profile keeps finished AppInbox commands one day unless the environment selects another retention', async () => {
    for (const profile of ['dev', 'prod', 'prod-hardened', 'prod-in-memory'] as const) {
        const configuration = await readApiV1Configuration(readerInput(validConfigurationEnvironment(profile)));
        assert.equal(configuration.appInbox.finishedRetentionMs, 24 * 60 * 60 * 1_000, profile);
    }
    const selected = await readApiV1Configuration(readerInput({
        ...validConfigurationEnvironment('prod-in-memory'),
        RALLAR_APP_INBOX_FINISHED_RETENTION_MS: '7200000'
    }));
    assert.equal(selected.appInbox.finishedRetentionMs, 7_200_000);
    for (const outOfRange of ['3599999', '2592000001']) {
        const error = await captureConfigurationError(readerInput({
            ...validConfigurationEnvironment(),
            RALLAR_APP_INBOX_FINISHED_RETENTION_MS: outOfRange
        }));
        assert.equal(
            error.issues.some((issue) => issue.path === 'appInbox.finishedRetentionMs'),
            true,
            outOfRange
        );
    }
});

test('every committed profile keeps history 90 days and heartbeats two days unless the environment selects other limits', async () => {
    const DAY_MS = 24 * 60 * 60 * 1_000;
    for (const profile of ['dev', 'prod', 'prod-hardened', 'prod-in-memory'] as const) {
        const configuration = await readApiV1Configuration(readerInput(validConfigurationEnvironment(profile)));
        assert.deepEqual(configuration.stateEventRetention, { historyMs: 90 * DAY_MS, heartbeatMs: 2 * DAY_MS }, profile);
    }
    const selected = await readApiV1Configuration(readerInput({
        ...validConfigurationEnvironment('prod-in-memory'),
        RALLAR_STATE_EVENT_HISTORY_RETENTION_MS: String(30 * DAY_MS),
        RALLAR_STATE_EVENT_HEARTBEAT_RETENTION_MS: String(3 * DAY_MS)
    }));
    assert.deepEqual(selected.stateEventRetention, { historyMs: 30 * DAY_MS, heartbeatMs: 3 * DAY_MS });
});

test('every committed profile keeps disconnected client sessions seven days unless the environment selects another retention', async () => {
    for (const profile of ['dev', 'prod', 'prod-hardened', 'prod-in-memory'] as const) {
        const configuration = await readApiV1Configuration(readerInput(validConfigurationEnvironment(profile)));
        assert.equal(configuration.clientSessions.disconnectedRetentionMs, 7 * 24 * 60 * 60 * 1_000, profile);
    }
    const selected = await readApiV1Configuration(readerInput({
        ...validConfigurationEnvironment('prod-in-memory'),
        RALLAR_CLIENT_SESSION_DISCONNECTED_RETENTION_MS: '3600000'
    }));
    assert.equal(selected.clientSessions.disconnectedRetentionMs, 3_600_000);
    for (const outOfRange of ['0', '2592000001']) {
        const error = await captureConfigurationError(readerInput({
            ...validConfigurationEnvironment(),
            RALLAR_CLIENT_SESSION_DISCONNECTED_RETENTION_MS: outOfRange
        }));
        assert.equal(
            error.issues.some((issue) => issue.path === 'clientSessions.disconnectedRetentionMs'),
            true,
            outOfRange
        );
    }
});

function readerInput(
    environmentValues: Record<string, string>,
    hardwareConcurrency = 4
): ReadApiV1ConfigurationInput {
    return {
        environment: environmentValues,
        hardwareConcurrency,
        readTextFile: (url) => readFile(url, 'utf8'),
        defaultsUrl: DEFAULTS_URL,
        profileUrls: {
            dev: DEV_URL,
            prod: PROD_URL,
            'prod-hardened': PROD_HARDENED_URL,
            'prod-in-memory': PROD_IN_MEMORY_URL
        },
        staticClientsUrl: STATIC_CLIENTS_URL
    };
}

async function captureConfigurationError(
    input: ReadApiV1ConfigurationInput
): Promise<ApiV1ConfigurationError> {
    try {
        await readApiV1Configuration(input);
    }
    catch (error) {
        assert.equal(error instanceof ApiV1ConfigurationError, true);
        return error as ApiV1ConfigurationError;
    }
    assert.fail('Expected configuration reader to throw.');
}

function assertRecursivelyFrozen(value: object): void {
    assert.equal(Object.isFrozen(value), true);
    for (const child of Object.values(value)) {
        if (typeof child === 'object' && child !== null) {
            assertRecursivelyFrozen(child);
        }
    }
}

test('configuration reader leaves the replica links off when none of their settings is given', async () => {
    const configuration = await readApiV1Configuration(readerInput(validConfigurationEnvironment()));

    assert.deepEqual(configuration.replicaLink, { mode: 'disabled' });
});

test('configuration reader turns the replica links on when all six of their settings are given', async () => {
    const configuration = await readApiV1Configuration(
        readerInput({ ...validConfigurationEnvironment(), ...REPLICA_LINK_ENVIRONMENT })
    );

    assert.deepEqual(configuration.replicaLink, {
        mode: 'mutual-tls',
        listenHostname: '10.0.0.2',
        listenPort: 8443,
        advertisedAddress: 'wss://10.0.0.2:8443',
        certificatePath: '/etc/rallar/link.crt',
        privateKeyPath: '/etc/rallar/link.key',
        certificateAuthorityPath: '/etc/rallar/link-ca.crt'
    });
});

/** A production environment, on PostgreSQL pub/sub, whose deployment gave no replica link setting. */
const PRODUCTION_WITHOUT_LINKS = Object.fromEntries(
    Object.entries(validConfigurationEnvironment('prod')).filter(([name]) => !(name in REPLICA_LINK_ENVIRONMENT))
);

test('configuration reader refuses PostgreSQL pub/sub without the replica links, naming each of their settings', async () => {
    const error = await captureConfigurationError(
        readerInput(PRODUCTION_WITHOUT_LINKS)
    );

    assert.deepEqual(
        error.issues.map((issue) => issue.environmentName).sort(),
        Object.keys(REPLICA_LINK_ENVIRONMENT).sort()
    );
});

test('configuration reader needs no replica link where no other process is reached through PostgreSQL', async () => {
    const configuration = await readApiV1Configuration(
        readerInput({ ...PRODUCTION_WITHOUT_LINKS, RALLAR_DB_PUBSUB: 'disabled' })
    );

    assert.deepEqual(configuration.replicaLink, { mode: 'disabled' });
});

for (const missing of Object.keys(REPLICA_LINK_ENVIRONMENT)) {
    test(`configuration reader refuses replica link settings without ${missing}`, async () => {
        const error = await captureConfigurationError(
            readerInput({ ...validConfigurationEnvironment(), ...REPLICA_LINK_ENVIRONMENT, [missing]: undefined })
        );

        assert.equal(error.issues.some((issue) => issue.environmentName === missing), true);
    });
}

for (
    const [name, value] of [
        ['RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS', 'ws://10.0.0.2:8443'],
        ['RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS', 'not an address'],
        ['RALLAR_REPLICA_LINK_LISTEN_PORT', '0'],
        ['RALLAR_REPLICA_LINK_LISTEN_PORT', '70000']
    ] as const
) {
    test(`configuration reader refuses ${name}=${value}: a link is dialed over wss on a real port`, async () => {
        const error = await captureConfigurationError(
            readerInput({ ...validConfigurationEnvironment(), ...REPLICA_LINK_ENVIRONMENT, [name]: value })
        );

        assert.equal(error.issues.some((issue) => issue.environmentName === name), true);
    });
}
