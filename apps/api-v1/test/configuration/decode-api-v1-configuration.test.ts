import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { API_MUTATION_COMPLETION_WAIT_MAX_ELAPSED_MS } from '@shared/api/mutation/api-mutation-completion-wait-max-elapsed-ms.ts';

import { ApiV1ConfigurationError } from '../../src/configuration/api-v1-configuration-error.ts';
import type { ApiV1ConfigurationSourceValue } from '../../src/configuration/decode-api-v1-configuration-source.ts';
import { decodeApiV1Configuration } from '../../src/configuration/decode-api-v1-configuration.ts';
import { readApiV1ConfigurationEnvironment } from '../../src/configuration/read-api-v1-configuration-environment.ts';
import {
    CONFIGURATION_SECRET_SENTINELS,
    REPLICA_LINK_SOURCE,
    validConfigurationProfileSource,
    validDecodeApiV1ConfigurationInput,
    type MutableApiV1ConfigurationSourceObject,
    type MutableDecodeApiV1ConfigurationInput
} from './api-v1-configuration-test-fixture.ts';

test('configuration decoder returns the complete normalized development contract', () => {
    const input = validDecodeApiV1ConfigurationInput();
    input.environmentSource = {
        http: {
            corsOrigins: [
                'http://localhost:5176',
                'http://localhost:5173'
            ]
        },
        authentication: {
            adminClientIds: ['zeta', 'admin']
        }
    };
    input.appliedEnvironmentOverrideNames = [
        'CORS_ORIGINS',
        'AUTH_ADMIN_CLIENT_IDS'
    ];

    const configuration = decodeApiV1Configuration(input);

    assert.equal(configuration.profile.name, 'dev');
    assert.equal(configuration.profile.productionHardening, false);
    assert.deepEqual(configuration.profile.appliedEnvironmentOverrideNames, [
        'AUTH_ADMIN_CLIENT_IDS',
        'CORS_ORIGINS'
    ]);
    assert.deepEqual(configuration.http.corsOrigins, [
        'http://localhost:5173',
        'http://localhost:5176'
    ]);
    assert.deepEqual(configuration.authentication.adminClientIds, ['admin', 'zeta']);
    assert.equal(
        configuration.authentication.credentialSecret,
        CONFIGURATION_SECRET_SENTINELS.authenticationCredentialSecret
    );
    assert.deepEqual(configuration.authentication.staticClients, [
        { clientId: 'admin', username: 'admin', password: 'admin-password' },
        { clientId: 'alice', username: 'alice', password: 'alice-password' }
    ]);
    assert.equal(configuration.database.mode, 'pglite-memory');
    assert.equal(configuration.ice.mode, 'local');
});

test('committed profiles resolve their intended database, delivery, and ICE modes', async () => {
    const defaultsSource = await readJsonResource('defaults-config.json');
    const cases = [
        {
            profileName: 'dev',
            environmentSource: {},
            secretsSource: {
                authenticationCredentialSecret: CONFIGURATION_SECRET_SENTINELS.authenticationCredentialSecret
            },
            expected: ['pglite-memory', 'local', 'local', false]
        },
        {
            profileName: 'prod',
            environmentSource: {
                authentication: { adminClientIds: ['production-operator'] },
                ice: { appName: 'rallar-production', region: 'eu' },
                blackBox: { operatorToken: { allowedClientIds: ['production-operator'] } },
                replicaLink: REPLICA_LINK_SOURCE
            },
            secretsSource: {
                authenticationCredentialSecret: 'production-auth-credential-secret-at-least-32-characters',
                databaseUrl: CONFIGURATION_SECRET_SENTINELS.databaseUrl,
                meteredApiKey: CONFIGURATION_SECRET_SENTINELS.meteredApiKey,
                blackBoxOperatorTokenSecret: CONFIGURATION_SECRET_SENTINELS.blackBoxOperatorTokenSecret
            },
            expected: ['postgres', 'postgres', 'metered', false]
        },
        {
            profileName: 'prod-hardened',
            environmentSource: {
                http: { corsOrigins: ['https://browser.example.test'] },
                authentication: { adminClientIds: ['production-operator'] },
                ice: { appName: 'rallar-production', region: 'eu' },
                blackBox: { operatorToken: { allowedClientIds: ['production-operator'] } },
                replicaLink: REPLICA_LINK_SOURCE
            },
            secretsSource: {
                authenticationCredentialSecret: 'production-auth-credential-secret-at-least-32-characters',
                databaseUrl: CONFIGURATION_SECRET_SENTINELS.databaseUrl,
                meteredApiKey: CONFIGURATION_SECRET_SENTINELS.meteredApiKey,
                blackBoxOperatorTokenSecret: CONFIGURATION_SECRET_SENTINELS.blackBoxOperatorTokenSecret
            },
            expected: ['postgres', 'postgres', 'metered', true]
        },
        {
            profileName: 'prod-in-memory',
            environmentSource: {},
            secretsSource: {
                authenticationCredentialSecret: CONFIGURATION_SECRET_SENTINELS.authenticationCredentialSecret,
                blackBoxOperatorTokenSecret: CONFIGURATION_SECRET_SENTINELS.blackBoxOperatorTokenSecret
            },
            expected: ['pglite-memory', 'local', 'local', false]
        }
    ] as const;

    for (const testCase of cases) {
        const configuration = decodeApiV1Configuration({
            hardwareConcurrency: 4,
            profileName: testCase.profileName,
            defaultsSource,
            profileSource: await readJsonResource(`${testCase.profileName}-config.json`),
            environmentSource: { ...testCase.environmentSource, group: { roomOwnedAppDataBindings: [] } },
            appliedEnvironmentOverrideNames: [],
            secretsSource: testCase.secretsSource,
            staticClientsSource: []
        });
        assert.deepEqual(
            [
                configuration.database.mode,
                configuration.database.pubSub,
                configuration.ice.mode,
                configuration.profile.productionHardening
            ],
            testCase.expected
        );
    }
});

test('the committed defaults bound a coalesced topology replan at 4.5 s after a 500 ms debounce (D288)', async () => {
    const input = validDecodeApiV1ConfigurationInput();
    input.defaultsSource = await readJsonResource('defaults-config.json');

    const configuration = decodeApiV1Configuration(input);

    assert.deepEqual(configuration.topology.recompute, { formationDebounceMs: 500, formationMaxWaitMs: 4_500 });
});

test('Metered ICE uses the mandatory default region when no override is provided', () => {
    const input = validDecodeApiV1ConfigurationInput();
    input.environmentSource = {
        ice: {
            mode: 'metered',
            appName: 'rallar-production'
        }
    };
    input.secretsSource = {
        authenticationCredentialSecret: CONFIGURATION_SECRET_SENTINELS.authenticationCredentialSecret,
        meteredApiKey: CONFIGURATION_SECRET_SENTINELS.meteredApiKey
    };

    const configuration = decodeApiV1Configuration(input);

    assert.equal(configuration.ice.mode, 'metered');
    assert.equal(configuration.ice.region, 'eu');
});

test('Cloudflare ICE resolves its key and keeps Metered as a reserve only when both Metered values are set', () => {
    const secrets = {
        authenticationCredentialSecret: CONFIGURATION_SECRET_SENTINELS.authenticationCredentialSecret,
        cloudflareTurnApiToken: CONFIGURATION_SECRET_SENTINELS.cloudflareTurnApiToken
    };
    const withoutReserve = validDecodeApiV1ConfigurationInput();
    withoutReserve.environmentSource = { ice: { mode: 'cloudflare', keyId: 'turn-key' } };
    withoutReserve.secretsSource = secrets;
    const withReserve = validDecodeApiV1ConfigurationInput();
    withReserve.environmentSource = { ice: { mode: 'cloudflare', keyId: 'turn-key', appName: 'rallar-production' } };
    withReserve.secretsSource = { ...secrets, meteredApiKey: CONFIGURATION_SECRET_SENTINELS.meteredApiKey };

    const { cacheTtlMs, rateLimit } = decodeApiV1Configuration(validDecodeApiV1ConfigurationInput()).ice;
    const cloudflare = {
        mode: 'cloudflare',
        keyId: 'turn-key',
        apiToken: CONFIGURATION_SECRET_SENTINELS.cloudflareTurnApiToken,
        cacheTtlMs,
        rateLimit
    };
    assert.deepEqual(decodeApiV1Configuration(withoutReserve).ice, { ...cloudflare, reserve: undefined });
    assert.deepEqual(decodeApiV1Configuration(withReserve).ice, {
        ...cloudflare,
        reserve: { appName: 'rallar-production', apiKey: CONFIGURATION_SECRET_SENTINELS.meteredApiKey, region: 'eu' }
    });
});

test('ICE rejects an incomplete provider pair and the values of a provider its mode does not use', () => {
    const { cloudflareTurnApiToken, meteredApiKey } = CONFIGURATION_SECRET_SENTINELS;
    const cases = [
        { ice: { mode: 'cloudflare' }, secrets: { cloudflareTurnApiToken }, paths: ['ice.keyId'] },
        { ice: { mode: 'cloudflare', keyId: 'turn-key' }, secrets: {}, paths: ['ice.apiToken'] },
        { ice: { mode: 'cloudflare', keyId: 'turn-key', appName: 'rallar' }, secrets: { cloudflareTurnApiToken }, paths: ['ice.apiKey'] },
        { ice: { mode: 'cloudflare', keyId: 'turn-key' }, secrets: { cloudflareTurnApiToken, meteredApiKey }, paths: ['ice.appName'] },
        {
            ice: { mode: 'metered', appName: 'rallar', keyId: 'turn-key' },
            secrets: { meteredApiKey, cloudflareTurnApiToken },
            paths: ['ice.apiToken', 'ice.keyId']
        },
        { ice: { mode: 'local', keyId: 'turn-key' }, secrets: { cloudflareTurnApiToken }, paths: ['ice.apiToken', 'ice.keyId'] }
    ];
    for (const testCase of cases) {
        const input = validDecodeApiV1ConfigurationInput();
        input.environmentSource = { ice: testCase.ice };
        input.secretsSource = { ...(input.secretsSource as MutableApiV1ConfigurationSourceObject), ...testCase.secrets };

        const error = captureConfigurationError(() => decodeApiV1Configuration(input));

        assert.deepEqual(error.issues.map((issue) => issue.path), testCase.paths, JSON.stringify(testCase.ice));
    }
});

test('local ICE ignores Metered region overrides', () => {
    const input = validDecodeApiV1ConfigurationInput();
    input.environmentSource = { ice: { region: 'us' } };

    const configuration = decodeApiV1Configuration(input);

    assert.equal(configuration.ice.mode, 'local');
});

test('configuration decoder rejects unknown and missing fields at every owned source boundary', () => {
    const cases = [
        {
            name: 'unknown top-level defaults field',
            mutate(input: MutableDecodeApiV1ConfigurationInput) {
                (input.defaultsSource as MutableApiV1ConfigurationSourceObject).surprise = true;
            },
            expectedPath: 'surprise'
        },
        {
            name: 'unknown nested defaults field',
            mutate(input: MutableDecodeApiV1ConfigurationInput) {
                const defaults = input.defaultsSource as MutableApiV1ConfigurationSourceObject;
                const http = defaults.http as MutableApiV1ConfigurationSourceObject;
                http.surprise = true;
            },
            expectedPath: 'http.surprise'
        },
        {
            name: 'missing required defaults section',
            mutate(input: MutableDecodeApiV1ConfigurationInput) {
                delete (input.defaultsSource as MutableApiV1ConfigurationSourceObject).group;
            },
            expectedPath: 'group'
        },
        {
            name: 'missing mandatory Metered ICE region',
            mutate(input: MutableDecodeApiV1ConfigurationInput) {
                const defaults = input.defaultsSource as MutableApiV1ConfigurationSourceObject;
                const ice = defaults.ice as MutableApiV1ConfigurationSourceObject;
                ice.mode = 'metered';
                ice.appName = 'rallar';
                delete ice.region;
                input.secretsSource = {
                    ...(input.secretsSource as MutableApiV1ConfigurationSourceObject),
                    meteredApiKey: CONFIGURATION_SECRET_SENTINELS.meteredApiKey
                };
            },
            expectedPath: 'ice.region'
        },
        {
            name: 'unknown profile field',
            mutate(input: MutableDecodeApiV1ConfigurationInput) {
                (input.profileSource as MutableApiV1ConfigurationSourceObject).surprise = true;
            },
            expectedPath: 'surprise'
        },
        {
            name: 'unknown environment field',
            mutate(input: MutableDecodeApiV1ConfigurationInput) {
                input.environmentSource = { surprise: true };
            },
            expectedPath: 'surprise'
        }
    ] as const;

    for (const testCase of cases) {
        const input = validDecodeApiV1ConfigurationInput();
        testCase.mutate(input);
        const error = captureConfigurationError(() => decodeApiV1Configuration(input));
        assert.equal(
            error.issues.some((issue) => issue.path === testCase.expectedPath),
            true,
            testCase.name
        );
    }
});

test('holder lease fits the runtime timer without overflowing to an immediate fence', () => {
    const input = validDecodeApiV1ConfigurationInput();
    const path = 'topology.delivery.leaseDurationMs';
    setPath(input.defaultsSource, path, 2_147_483_647);
    assert.equal(decodeApiV1Configuration(input).topology.delivery.leaseDurationMs, 2_147_483_647);

    setPath(input.defaultsSource, path, 2_147_483_648);
    const error = captureConfigurationError(() => decodeApiV1Configuration(input));
    assert.ok(error.issues.some((issue) => issue.path === path));
});

test('configuration decoder validates every numeric policy boundary without fallback', () => {
    const integerMinimums = [
        ['http.port', 1],
        ['http.preflightMaxAgeSeconds', 0],
        ['database.applicationPool.maxConnections', 1],
        ['database.applicationPool.idleTimeoutSeconds', 0],
        ['database.applicationPool.statementTimeoutMs', 0],
        ['database.applicationPool.idleInTransactionTimeoutMs', 0],
        ['database.listenerPool.maxConnections', 1],
        ['database.listenerPool.idleTimeoutSeconds', 0],
        ['authentication.sessionTtlMs', 1],
        ['authentication.webSocketTicketTtlMs', 1],
        ['authentication.agentSessionTicketTtlMs', 1],
        ['authentication.maxConcurrentPasswordDerivations', 1],
        ['authentication.rateLimits.windowMs', 1],
        ['authentication.rateLimits.loginIp', 1],
        ['authentication.rateLimits.loginUsername', 1],
        ['authentication.rateLimits.registrationIp', 1],
        ['authentication.rateLimits.registrationUsername', 1],
        ['authentication.rateLimits.webSocketTicket', 1],
        ['clientSessions.disconnectedRetentionMs', 1],
        ['stateApi.rateLimits.windowMs', 1],
        ['stateApi.rateLimits.request', 1],
        ['stateApi.rateLimits.eventList', 1],
        ['stateApi.rateLimits.refusedLogin', 1],
        ['group.defaultMaxMembers', 0],
        ['group.currentSnapshotCacheMaxEntries', 1],
        ['group.admission.windowMs', 1],
        ['group.admission.joinPrincipal', 1],
        ['group.admission.joinGroup', 1],
        ['group.admission.presencePrincipal', 1],
        ['group.admission.presenceGroup', 1],
        ['topology.planning.rttReportingDegreeLimit', 1],
        ['topology.planning.treeMinSize', 1],
        ['topology.planning.meshMinSize', 1],
        ['topology.planning.meshParamK', 1],
        ['topology.planning.meshExitWidth', 0],
        ['topology.planning.treeExitWidth', 0],
        ['topology.planning.rttReplanMinimumLayoutAgeMs', 0],
        ['topology.recompute.formationDebounceMs', 0],
        ['topology.recompute.formationMaxWaitMs', 0],
        ['topology.rttRefinement.minIntervalMs', 0],
        ['topology.rttRefinement.vivaldiDeltaThresholdMs', 0],
        ['topology.queueResilience.failureThreshold', 1],
        ['topology.queueResilience.openDurationMs', 1],
        ['topology.queueResilience.resetDurationMs', 1],
        ['topology.queueResilience.samplingDurationMs', 1],
        ['topology.delivery.publicationRetentionMs', 1],
        ['topology.delivery.heartbeatIntervalMs', 1],
        ['topology.delivery.leaseDurationMs', 2],
        ['topology.delivery.antiEntropyIntervalMs', 1],
        ['topology.delivery.pageSize', 1],
        ['topology.delivery.maxPagesPerTurn', 1],
        ['topology.delivery.maxEntriesPerTurn', 1],
        ['topology.delivery.compactionIntervalMs', 1],
        ['topology.delivery.compactionPageSize', 1],
        ['topology.delivery.reconnectBatchWindowMs', 0],
        ['topology.delivery.consumerRetentionMs', 1],
        ['appInbox.completionWait.maxElapsedMs', 0],
        ['appInbox.completionWait.retryIntervalMs', 0],
        ['appInbox.completionWait.maxRetryIntervalMs', 0],
        ['ice.cacheTtlMs', 1],
        ['ice.rateLimit.windowMs', 1],
        ['ice.rateLimit.requests', 1],
        ['blackBox.operatorToken.ttlMs', 1],
        ['blackBox.pgliteEvidence.pollIntervalMs', 1]
    ] as const;

    for (const [path, minimum] of integerMinimums) {
        const validInput = validDecodeApiV1ConfigurationInput();
        setPath(validInput.defaultsSource, path, minimum);
        preserveCrossFieldValidity(validInput, path);
        assert.doesNotThrow(
            () => decodeApiV1Configuration(validInput),
            `${path} accepts ${minimum}`
        );

        const invalidInput = validDecodeApiV1ConfigurationInput();
        setPath(invalidInput.defaultsSource, path, minimum - 1);
        const error = captureConfigurationError(() => decodeApiV1Configuration(invalidInput));
        assert.equal(
            error.issues.some((issue) => issue.path === path),
            true,
            `${path} rejects ${minimum - 1}`
        );
    }

    for (const [value, valid] of [[-0.01, false], [0, true], [1, true], [1.01, false]] as const) {
        const input = validDecodeApiV1ConfigurationInput();
        setPath(input.defaultsSource, 'appInbox.completionWait.jitterRatio', value);
        if (valid) {
            assert.doesNotThrow(() => decodeApiV1Configuration(input));
        }
        else {
            const error = captureConfigurationError(() => decodeApiV1Configuration(input));
            assert.equal(
                error.issues.some((issue) => issue.path === 'appInbox.completionWait.jitterRatio'),
                true
            );
        }
    }

    for (const [value, valid] of [[65_535, true], [65_536, false]] as const) {
        const input = validDecodeApiV1ConfigurationInput();
        setPath(input.defaultsSource, 'http.port', value);
        if (valid) {
            assert.doesNotThrow(() => decodeApiV1Configuration(input));
        }
        else {
            assert.equal(
                captureConfigurationError(() => decodeApiV1Configuration(input)).issues.some(
                    (issue) => issue.path === 'http.port'
                ),
                true
            );
        }
    }

    for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
        const input = validDecodeApiV1ConfigurationInput();
        setPath(input.defaultsSource, 'topology.planning.degreeLimit', invalid);
        const error = captureConfigurationError(() => decodeApiV1Configuration(input));
        assert.equal(error.issues.some((issue) => issue.path === 'topology.planning.degreeLimit'), true);
    }
});

test('configuration decoder validates URLs, origins, enums, set duplicates, and ordered arrays', () => {
    const invalidCases = [
        ['publicApi.apiBaseUrl', 'ftp://api.example.test'],
        ['publicApi.wsBaseUrl', 'https://api.example.test'],
        ['http.corsOrigins', ['not-an-origin']],
        ['database.mode', 'sqlite'],
        ['authentication.registrationMode', 'anyone'],
        ['topology.replay.mode', 'sometimes'],
        ['ice.mode', 'turn'],
        ['http.corsOrigins', ['https://app.example.test', 'https://app.example.test']],
        ['authentication.adminClientIds', ['admin', 'admin']]
    ] as const;

    for (const [path, value] of invalidCases) {
        const input = validDecodeApiV1ConfigurationInput();
        setPath(input.defaultsSource, path, value);
        const error = captureConfigurationError(() => decodeApiV1Configuration(input));
        assert.equal(error.issues.some((issue) => issue.path.startsWith(path)), true, path);
    }

    const input = validDecodeApiV1ConfigurationInput();
    setPath(input.defaultsSource, 'crdt.documentTypePolicies', [
        { documentType: 'ordered-second', rollout: 'disabled' },
        { documentType: 'ordered-first', rollout: 'production' }
    ]);
    const configuration = decodeApiV1Configuration(input);
    assert.deepEqual(
        configuration.crdt.documentTypePolicies.map((policy) => policy.documentType),
        ['ordered-first', 'ordered-second']
    );

    const invalidDatabaseUrlInput = validDecodeApiV1ConfigurationInput();
    setPath(invalidDatabaseUrlInput.defaultsSource, 'database.mode', 'postgres');
    setPath(invalidDatabaseUrlInput.defaultsSource, 'database.pubSub', 'postgres');
    setPath(
        invalidDatabaseUrlInput.defaultsSource,
        'database.schemaInitialization',
        'disabled'
    );
    invalidDatabaseUrlInput.secretsSource = {
        authenticationCredentialSecret: CONFIGURATION_SECRET_SENTINELS.authenticationCredentialSecret,
        databaseUrl: 'database-url-secret-sentinel'
    };
    const invalidDatabaseUrlError = captureConfigurationError(() => decodeApiV1Configuration(invalidDatabaseUrlInput));
    assert.equal(
        invalidDatabaseUrlError.issues.some((issue) => issue.path === 'database.url'),
        true
    );
    assert.equal(
        invalidDatabaseUrlError.message.includes('database-url-secret-sentinel'),
        false
    );
});

test('grantedWsTopics defaults to empty, decodes the JSON environment value and refuses an unknown key, a reserved topic id and an unknown fanout', () => {
    assert.deepEqual(decodeApiV1Configuration(validDecodeApiV1ConfigurationInput()).grantedWsTopics, []);

    const environment = readApiV1ConfigurationEnvironment({
        RALLAR_GRANTED_WS_TOPICS_JSON: '[{"topicId":"room.bb-granted-feed","fanout":"outbox","serverProducerIds":["feed"]},' +
            '{"topicId":"app.scores","typeId":"scores.v1","fanout":"live-only","serverProducerIds":[]}]'
    });
    const configured = decodeApiV1Configuration({
        ...validDecodeApiV1ConfigurationInput(),
        environmentSource: environment.environmentSource
    });
    assert.deepEqual(configured.grantedWsTopics, [
        { topicId: 'room.bb-granted-feed', fanout: 'outbox', serverProducerIds: ['feed'] },
        { topicId: 'app.scores', typeId: 'scores.v1', fanout: 'live-only', serverProducerIds: [] }
    ]);
    assert.deepEqual(environment.appliedEnvironmentOverrideNames, ['RALLAR_GRANTED_WS_TOPICS_JSON']);

    for (
        const topic of [
            { topicId: 'room.feed', fanout: 'outbox', serverProducerIds: [], scope: 'room' },
            { topicId: 'rallar.feed', fanout: 'outbox', serverProducerIds: [] },
            { topicId: 'room.feed', fanout: 'broadcast', serverProducerIds: [] }
        ]
    ) {
        const input = validDecodeApiV1ConfigurationInput();
        setPath(input.defaultsSource, 'grantedWsTopics', [topic]);
        const error = captureConfigurationError(() => decodeApiV1Configuration(input));
        assert.deepEqual(error.issues.map((issue) => [issue.source, issue.path, issue.code]), [
            ['defaults', 'grantedWsTopics', 'invalid-granted-ws-topic']
        ], JSON.stringify(topic));
    }
});

test('roomScopedWsTopics defaults to empty, decodes the JSON environment value and refuses what a granted topic refuses, a producer list and a topic id also configured granted', () => {
    assert.deepEqual(decodeApiV1Configuration(validDecodeApiV1ConfigurationInput()).roomScopedWsTopics, []);

    const environment = readApiV1ConfigurationEnvironment({
        RALLAR_ROOM_SCOPED_WS_TOPICS_JSON: '[{"topicId":"app.room-feed","fanout":"none"},' +
            '{"topicId":"app.room-feed","typeId":"scores.v1","fanout":"live-only"}]'
    });
    const configured = decodeApiV1Configuration({
        ...validDecodeApiV1ConfigurationInput(),
        environmentSource: environment.environmentSource
    });
    assert.deepEqual(configured.roomScopedWsTopics, [
        { topicId: 'app.room-feed', fanout: 'none' },
        { topicId: 'app.room-feed', typeId: 'scores.v1', fanout: 'live-only' }
    ]);
    assert.deepEqual(environment.appliedEnvironmentOverrideNames, ['RALLAR_ROOM_SCOPED_WS_TOPICS_JSON']);

    for (
        const topics of [
            [{ topicId: 'app.feed', fanout: 'none', serverProducerIds: [] }],
            [{ topicId: 'rallar.feed', fanout: 'none' }],
            [{ topicId: 'app.feed', fanout: 'broadcast' }],
            [{ topicId: 'app.feed', fanout: 'none' }, { topicId: 'app.feed', fanout: 'outbox' }],
            [{ topicId: 'room.alm-conformance-granted', typeId: 'feed.v1', fanout: 'none' }]
        ]
    ) {
        const input = validDecodeApiV1ConfigurationInput();
        setPath(input.defaultsSource, 'grantedWsTopics', [
            { topicId: 'room.alm-conformance-granted', fanout: 'outbox', serverProducerIds: [] }
        ]);
        setPath(input.defaultsSource, 'roomScopedWsTopics', topics);
        const error = captureConfigurationError(() => decodeApiV1Configuration(input));
        assert.deepEqual(error.issues.map((issue) => [issue.source, issue.path, issue.code]), [
            ['defaults', 'roomScopedWsTopics', 'invalid-room-scoped-ws-topic']
        ], JSON.stringify(topics));
    }
});

test('a topic id under room.granted. is configured granted alone, since its name makes it granted', () => {
    const granted = validDecodeApiV1ConfigurationInput();
    setPath(granted.defaultsSource, 'grantedWsTopics', [
        { topicId: 'room.granted.scores', fanout: 'outbox', serverProducerIds: ['scores'] }
    ]);
    assert.deepEqual(decodeApiV1Configuration(granted).grantedWsTopics, [
        { topicId: 'room.granted.scores', fanout: 'outbox', serverProducerIds: ['scores'] }
    ]);

    const roomScoped = validDecodeApiV1ConfigurationInput();
    setPath(roomScoped.defaultsSource, 'roomScopedWsTopics', [{ topicId: 'room.granted.scores', fanout: 'live-only' }]);
    const error = captureConfigurationError(() => decodeApiV1Configuration(roomScoped));
    assert.deepEqual(error.issues.map((issue) => [issue.path, issue.code]), [
        ['roomScopedWsTopics', 'invalid-room-scoped-ws-topic']
    ]);
    assert.match(error.issues[0]!.message, /\$\[0\]\.topicId granted-topic/u);
});

test('allowsFast is taken on a live-only room-scoped topic, and refused beside another fanout, as another type and on a granted topic', () => {
    const live = { topicId: 'app.input', fanout: 'live-only' };
    const input = validDecodeApiV1ConfigurationInput();
    setPath(input.defaultsSource, 'roomScopedWsTopics', [
        { ...live, allowsFast: true },
        { topicId: 'app.chat', fanout: 'outbox', allowsFast: false }
    ]);
    assert.deepEqual(decodeApiV1Configuration(input).roomScopedWsTopics, [
        { ...live, allowsFast: true },
        { topicId: 'app.chat', fanout: 'outbox', allowsFast: false }
    ]);

    for (
        const [field, topic] of [
            ['roomScopedWsTopics', { ...live, fanout: 'outbox', allowsFast: true }],
            ['roomScopedWsTopics', { ...live, fanout: 'none', allowsFast: true }],
            ['roomScopedWsTopics', { ...live, allowsFast: 'yes' }],
            ['grantedWsTopics', { ...live, serverProducerIds: [], allowsFast: true }]
        ] as const
    ) {
        const refused = validDecodeApiV1ConfigurationInput();
        setPath(refused.defaultsSource, field, [topic]);
        const error = captureConfigurationError(() => decodeApiV1Configuration(refused));
        assert.deepEqual(error.issues.map((issue) => issue.path), [field], JSON.stringify(topic));
    }
});

test('configuration decoder reports malformed CRDT and topology values instead of defaulting', () => {
    const input = validDecodeApiV1ConfigurationInput();
    setPath(input.defaultsSource, 'crdt.documentTypePolicies', [
        { documentType: 'room-state', rollout: 'unknown' }
    ]);
    setPath(input.environmentSource, 'topology.planning.degreeLimit', 'not-a-number');

    const error = captureConfigurationError(() => decodeApiV1Configuration(input));

    assert.deepEqual(
        error.issues.map((issue) => [issue.source, issue.path]),
        [
            ['defaults', 'crdt.documentTypePolicies'],
            ['environment', 'topology.planning.degreeLimit']
        ]
    );
});

test('configuration decoder enforces database, pub-sub, ICE, replay, and worker invariants', () => {
    const cases = [
        {
            name: 'PostgreSQL pub-sub on PGlite',
            mutate(input: MutableDecodeApiV1ConfigurationInput) {
                setPath(input.defaultsSource, 'database.pubSub', 'postgres');
            },
            path: 'database.pubSub'
        },
        {
            name: 'local pub-sub on PostgreSQL',
            mutate(input: MutableDecodeApiV1ConfigurationInput) {
                setPath(input.defaultsSource, 'database.mode', 'postgres');
                setPath(input.defaultsSource, 'database.pubSub', 'local');
                input.secretsSource = {
                    ...(input.secretsSource as MutableApiV1ConfigurationSourceObject),
                    databaseUrl: CONFIGURATION_SECRET_SENTINELS.databaseUrl
                };
            },
            path: 'database.pubSub'
        },
        {
            name: 'file PGlite memory path',
            mutate(input: MutableDecodeApiV1ConfigurationInput) {
                setPath(input.defaultsSource, 'database.mode', 'pglite-file');
            },
            path: 'database.dataDirectory'
        },
        {
            name: 'PGlite auto schema init on PostgreSQL',
            mutate(input: MutableDecodeApiV1ConfigurationInput) {
                setPath(input.defaultsSource, 'database.mode', 'postgres');
                setPath(input.defaultsSource, 'database.pubSub', 'postgres');
                input.secretsSource = {
                    ...(input.secretsSource as MutableApiV1ConfigurationSourceObject),
                    databaseUrl: CONFIGURATION_SECRET_SENTINELS.databaseUrl
                };
            },
            path: 'database.schemaInitialization'
        },
        {
            name: 'disabled queue workers on PGlite',
            mutate(input: MutableDecodeApiV1ConfigurationInput) {
                setPath(input.defaultsSource, 'topology.replay.queueWorkers', 'disabled');
            },
            path: 'topology.replay.queueWorkers'
        },
        {
            name: 'local ICE with Metered fields',
            mutate(input: MutableDecodeApiV1ConfigurationInput) {
                setPath(input.defaultsSource, 'ice.appName', 'rallar');
            },
            path: 'ice.appName'
        },
        {
            name: 'Metered ICE without credentials',
            mutate(input: MutableDecodeApiV1ConfigurationInput) {
                setPath(input.defaultsSource, 'ice.mode', 'metered');
                setPath(input.defaultsSource, 'ice.appName', 'rallar');
                setPath(input.defaultsSource, 'ice.region', 'eu');
            },
            path: 'ice.apiKey'
        },
        {
            name: 'replan maximum wait below its debounce',
            mutate(input: MutableDecodeApiV1ConfigurationInput) {
                setPath(input.defaultsSource, 'topology.recompute.formationMaxWaitMs', 100);
            },
            path: 'topology.recompute.formationMaxWaitMs'
        }
    ] as const;

    for (const testCase of cases) {
        const input = validDecodeApiV1ConfigurationInput();
        testCase.mutate(input);
        const error = captureConfigurationError(() => decodeApiV1Configuration(input));
        assert.equal(error.issues.some((issue) => issue.path === testCase.path), true, testCase.name);
    }
});

test('configuration decoder aggregates deterministic issues from every source category', () => {
    const input = validDecodeApiV1ConfigurationInput();
    setPath(input.defaultsSource, 'http.port', 0);
    input.profileSource = {
        profile: { productionHardening: false },
        http: { preflightMaxAgeSeconds: -1 }
    };
    input.environmentSource = {
        topology: { planning: { degreeLimit: 'invalid' } }
    };
    input.secretsSource = {};
    setPath(input.defaultsSource, 'topology.delivery.pageSize', 1_001);

    const error = captureConfigurationError(() => decodeApiV1Configuration(input));

    assert.deepEqual(
        error.issues.map((issue) => [issue.source, issue.path]),
        [
            ['defaults', 'http.port'],
            ['profile', 'http.preflightMaxAgeSeconds'],
            ['environment', 'topology.planning.degreeLimit'],
            ['secret', 'authentication.credentialSecret'],
            ['invariant', 'topology.delivery.pageSize']
        ]
    );
});

test('configuration decoder requires the mesh parameter below the topology degree limit', () => {
    for (const [degreeLimit, meshParamK, valid] of [[4, 4, false], [4, 5, false], [4, 3, true], [2, 1, true]] as const) {
        const input = validDecodeApiV1ConfigurationInput();
        setPath(input.defaultsSource, 'topology.planning.degreeLimit', degreeLimit);
        setPath(input.defaultsSource, 'topology.planning.meshParamK', meshParamK);
        if (valid) {
            assert.doesNotThrow(() => decodeApiV1Configuration(input));
        }
        else {
            const error = captureConfigurationError(() => decodeApiV1Configuration(input));
            assert.deepEqual(
                error.issues.map((issue) => [issue.source, issue.path, issue.code]),
                [['invariant', 'topology.planning.meshParamK', 'mesh-param-k-not-below-degree-limit']]
            );
        }
    }

    const input = validDecodeApiV1ConfigurationInput();
    setPath(input.defaultsSource, 'topology.planning.degreeLimit', 0);
    assert.equal(
        captureConfigurationError(() => decodeApiV1Configuration(input)).issues.some(
            (issue) => issue.path === 'topology.planning.degreeLimit'
        ),
        true
    );
});

test('configuration decoder refuses a topology link limit below 2 with its own message', () => {
    const input = validDecodeApiV1ConfigurationInput();
    setPath(input.defaultsSource, 'topology.planning.degreeLimit', 1);
    setPath(input.defaultsSource, 'topology.planning.meshParamK', 1);

    const error = captureConfigurationError(() => decodeApiV1Configuration(input));

    assert.deepEqual(
        error.issues.map((issue) => [issue.source, issue.path, issue.code, issue.message]),
        [
            ['invariant', 'topology.planning.degreeLimit', 'degree-limit-below-two', 'degreeLimit must be at least 2'],
            ['invariant', 'topology.planning.meshParamK', 'mesh-param-k-not-below-degree-limit', 'meshParamK must be less than degreeLimit']
        ]
    );
});

test('configuration decoder reports a topology rule whose fields are valid beside an invalid field it does not read', () => {
    const input = validDecodeApiV1ConfigurationInput();
    setPath(input.defaultsSource, 'topology.planning.meshParamK', 0);
    setPath(input.defaultsSource, 'topology.planning.treeMinSize', 10);
    setPath(input.defaultsSource, 'topology.planning.meshMinSize', 9);

    const error = captureConfigurationError(() => decodeApiV1Configuration(input));

    assert.deepEqual(
        error.issues.filter((issue) => issue.path.startsWith('topology.planning.')).map((issue) => [issue.path, issue.code]),
        [
            ['topology.planning.meshParamK', 'invalid-integer'],
            ['topology.planning.meshMinSize', 'mesh-min-size-before-tree-min-size']
        ]
    );
});

test('configuration decoder rejects weak authentication credentials in every profile', () => {
    const input = validDecodeApiV1ConfigurationInput();
    input.secretsSource = {
        ...CONFIGURATION_SECRET_SENTINELS,
        authenticationCredentialSecret: 'too-short'
    };

    const error = captureConfigurationError(() => decodeApiV1Configuration(input));

    assert.equal(
        error.issues.some((issue) => issue.path === 'authentication.credentialSecret' && issue.code === 'auth-secret-strength'),
        true
    );
    assert.equal(error.toSafeString().includes('too-short'), false);
});

test('configuration decoder never retains or renders secret values in failures', () => {
    const input = validDecodeApiV1ConfigurationInput();
    setPath(input.defaultsSource, 'database.mode', 'postgres');
    setPath(input.defaultsSource, 'database.pubSub', 'postgres');
    setPath(input.defaultsSource, 'database.schemaInitialization', 'disabled');
    setPath(input.defaultsSource, 'ice.mode', 'cloudflare');
    setPath(input.defaultsSource, 'ice.keyId', 'turn-key');
    setPath(input.defaultsSource, 'ice.appName', 'rallar');
    setPath(input.defaultsSource, 'ice.region', 'eu');
    setPath(input.defaultsSource, 'blackBox.operatorToken.mode', 'enabled');
    setPath(input.defaultsSource, 'blackBox.operatorToken.allowedClientIds', ['admin']);
    input.secretsSource = { ...CONFIGURATION_SECRET_SENTINELS };
    input.environmentSource = { http: { port: 0 } };

    const error = captureConfigurationError(() => decodeApiV1Configuration(input));
    const renderings = [
        error.message,
        error.toSafeString(),
        JSON.stringify(error),
        JSON.stringify(error.issues)
    ];

    for (const sentinel of Object.values(CONFIGURATION_SECRET_SENTINELS)) {
        for (const rendering of renderings) {
            assert.equal(rendering.includes(sentinel), false);
        }
    }
});

test('production hardening validates the effective configuration and cannot be weakened', () => {
    const input = validDecodeApiV1ConfigurationInput();
    input.profileName = 'prod-hardened';
    input.profileSource = { profile: { productionHardening: false } };

    const error = captureConfigurationError(() => decodeApiV1Configuration(input));

    assert.equal(error.issues.some((issue) => issue.path === 'profile.productionHardening'), true);
    assert.equal(error.issues.some((issue) => issue.path === 'database.mode'), true);
    assert.equal(error.issues.some((issue) => issue.path === 'publicApi.apiBaseUrl'), true);
    assert.equal(error.issues.some((issue) => issue.path === 'ice.mode'), true);
});

test('production hardening accepts either TURN provider', () => {
    for (const ice of [{ mode: 'metered', appName: 'rallar' }, { mode: 'cloudflare', keyId: 'turn-key' }]) {
        const input = validDecodeApiV1ConfigurationInput();
        input.profileName = 'prod-hardened';
        input.environmentSource = { ice };
        input.secretsSource = {
            ...(input.secretsSource as MutableApiV1ConfigurationSourceObject),
            ...(ice.mode === 'metered'
                ? { meteredApiKey: CONFIGURATION_SECRET_SENTINELS.meteredApiKey }
                : { cloudflareTurnApiToken: CONFIGURATION_SECRET_SENTINELS.cloudflareTurnApiToken })
        };

        const error = captureConfigurationError(() => decodeApiV1Configuration(input));

        assert.deepEqual(error.issues.filter((issue) => issue.path.startsWith('ice.')), [], ice.mode);
    }
});

test('only the prod-hardened profile enables production hardening', () => {
    for (const profileName of ['dev', 'prod', 'prod-in-memory'] as const) {
        const input = validDecodeApiV1ConfigurationInput();
        input.profileName = profileName;
        input.profileSource = { profile: { productionHardening: true } };

        const error = captureConfigurationError(() => decodeApiV1Configuration(input));

        assert.equal(
            error.issues.some((issue) =>
                issue.path === 'profile.productionHardening' &&
                issue.code === 'profile-hardening-mismatch'
            ),
            true,
            profileName
        );
    }
});

function captureConfigurationError(run: () => void): ApiV1ConfigurationError {
    try {
        run();
    }
    catch (error) {
        assert.equal(error instanceof ApiV1ConfigurationError, true);
        return error as ApiV1ConfigurationError;
    }
    throw new Error('Expected ApiV1ConfigurationError');
}

function setPath(
    source: ApiV1ConfigurationSourceValue | undefined,
    path: string,
    value: ApiV1ConfigurationSourceValue | undefined
): void {
    const segments = path.split('.');
    let current = source as MutableApiV1ConfigurationSourceObject;
    for (const segment of segments.slice(0, -1)) {
        const child = current[segment];
        if (typeof child !== 'object' || child === null || Array.isArray(child)) {
            const replacement: MutableApiV1ConfigurationSourceObject = {};
            current[segment] = replacement;
            current = replacement;
        }
        else {
            current = child as MutableApiV1ConfigurationSourceObject;
        }
    }
    current[segments.at(-1)!] = value;
}

function preserveCrossFieldValidity(
    input: MutableDecodeApiV1ConfigurationInput,
    path: string
): void {
    if (path === 'authentication.sessionTtlMs') {
        setPath(input.defaultsSource, 'clientSessions.disconnectedRetentionMs', 1);
    }
    if (path === 'topology.planning.meshMinSize') {
        setPath(input.defaultsSource, 'topology.planning.treeMinSize', 1);
    }
    if (path === 'topology.delivery.maxEntriesPerTurn') {
        setPath(input.defaultsSource, 'topology.delivery.pageSize', 1);
    }
    if (path === 'topology.recompute.formationMaxWaitMs') {
        setPath(input.defaultsSource, 'topology.recompute.formationDebounceMs', 0);
    }
    if (path === 'topology.delivery.leaseDurationMs') {
        setPath(input.defaultsSource, 'topology.delivery.heartbeatIntervalMs', 1);
    }
    if (path === 'appInbox.completionWait.maxRetryIntervalMs') {
        setPath(input.defaultsSource, 'appInbox.completionWait.retryIntervalMs', 0);
    }
}

async function readJsonResource(
    name: string
): Promise<ApiV1ConfigurationSourceValue> {
    return JSON.parse(
        await readFile(
            new URL(`../../resources/configuration/${name}`, import.meta.url),
            'utf8'
        )
    ) as ApiV1ConfigurationSourceValue;
}

test('configuration decoder bounds password derivations by the host cores minus one unless a source names the bound', async () => {
    const defaultsSource = await readJsonResource('defaults-config.json');
    const fromHost = decodeApiV1Configuration({
        ...validDecodeApiV1ConfigurationInput(),
        defaultsSource,
        hardwareConcurrency: 4
    });
    assert.equal(fromHost.authentication.maxConcurrentPasswordDerivations, 3);

    const singleCore = decodeApiV1Configuration({
        ...validDecodeApiV1ConfigurationInput(),
        defaultsSource,
        hardwareConcurrency: 1
    });
    assert.equal(singleCore.authentication.maxConcurrentPasswordDerivations, 1);

    const fromEnvironment = decodeApiV1Configuration({
        ...validDecodeApiV1ConfigurationInput(),
        defaultsSource,
        hardwareConcurrency: 4,
        environmentSource: { authentication: { maxConcurrentPasswordDerivations: 7 }, group: { roomOwnedAppDataBindings: [] } }
    });
    assert.equal(fromEnvironment.authentication.maxConcurrentPasswordDerivations, 7);
});

test('the AppInbox completion wait defaults to the shared API mutation ceiling unless a source names one', async () => {
    const defaultsSource = await readJsonResource('defaults-config.json');
    const fromDefault = decodeApiV1Configuration({ ...validDecodeApiV1ConfigurationInput(), defaultsSource });
    assert.equal(fromDefault.appInbox.completionWait.maxElapsedMs, API_MUTATION_COMPLETION_WAIT_MAX_ELAPSED_MS);

    const fromEnvironment = decodeApiV1Configuration({
        ...validDecodeApiV1ConfigurationInput(),
        defaultsSource,
        environmentSource: { appInbox: { completionWait: { maxElapsedMs: 5_000 } }, group: { roomOwnedAppDataBindings: [] } }
    });
    assert.equal(fromEnvironment.appInbox.completionWait.maxElapsedMs, 5_000);
});

test('configuration decoder rejects a host core count that is not a positive safe integer', async () => {
    const defaultsSource = await readJsonResource('defaults-config.json');
    const error = captureConfigurationError(() =>
        decodeApiV1Configuration({ ...validDecodeApiV1ConfigurationInput(), defaultsSource, hardwareConcurrency: Number.NaN })
    );
    assert.equal(
        error.issues.some((issue) => issue.path === 'authentication.maxConcurrentPasswordDerivations' && issue.code === 'invalid-host-concurrency'),
        true
    );
});

test('configuration decoder rejects a queue resilience source naming the retired fairness selection window', () => {
    const input = validDecodeApiV1ConfigurationInput();
    input.profileSource = {
        ...validConfigurationProfileSource(),
        topology: { queueResilience: { maxFairnessSelectionsPerWindow: 10 } }
    };

    const error = captureConfigurationError(() => decodeApiV1Configuration(input));

    assert.equal(
        error.issues.some((issue) =>
            issue.source === 'profile' && issue.code === 'unknown-property' &&
            issue.path === 'topology.queueResilience.maxFairnessSelectionsPerWindow'
        ),
        true,
        JSON.stringify(error.issues)
    );
});

test('configuration decoder rejects an AppInbox source naming a lane budget policy: the RETRY quota is not configurable', async () => {
    const input = validDecodeApiV1ConfigurationInput();
    input.defaultsSource = await readJsonResource('defaults-config.json');
    assert.equal(Object.hasOwn(decodeApiV1Configuration(input).appInbox, 'laneBudgetPolicy'), false);
    input.profileSource = { ...validConfigurationProfileSource(), appInbox: { laneBudgetPolicy: 'fixed-retry-two' } };

    const error = captureConfigurationError(() => decodeApiV1Configuration(input));

    assert.equal(
        error.issues.some((issue) => issue.source === 'profile' && issue.code === 'unknown-property' && issue.path === 'appInbox.laneBudgetPolicy'),
        true,
        JSON.stringify(error.issues)
    );
});

test('configuration decoder rejects a queue resilience source naming a rate key: the breaker and the lane budget govern claims', async () => {
    const rateKeys = ['initialRate', 'maxRate', 'increaseRate', 'decreaseRate'] as const;
    const defaults = validDecodeApiV1ConfigurationInput();
    defaults.defaultsSource = await readJsonResource('defaults-config.json');
    const queueResilience = decodeApiV1Configuration(defaults).topology.queueResilience;
    assert.deepEqual(rateKeys.filter((key) => Object.hasOwn(queueResilience, key)), []);

    for (const key of rateKeys) {
        const input = validDecodeApiV1ConfigurationInput();
        input.profileSource = { ...validConfigurationProfileSource(), topology: { queueResilience: { [key]: 1 } } };

        const error = captureConfigurationError(() => decodeApiV1Configuration(input));

        assert.equal(
            error.issues.some((issue) =>
                issue.source === 'profile' && issue.code === 'unknown-property' &&
                issue.path === `topology.queueResilience.${key}`
            ),
            true,
            JSON.stringify(error.issues)
        );
    }
});

test('configuration decoder requires the AppInbox flight hold and bounds it by the lane concurrency and the largest flight', () => {
    assert.equal(decodeApiV1Configuration(validDecodeApiV1ConfigurationInput()).appInbox.newLaneHeldRows, 16);
    const unnamed = validDecodeApiV1ConfigurationInput();
    const unnamedAppInbox = (unnamed.defaultsSource as MutableApiV1ConfigurationSourceObject).appInbox;
    delete (unnamedAppInbox as MutableApiV1ConfigurationSourceObject).newLaneHeldRows;
    assert.deepEqual(
        captureConfigurationError(() => decodeApiV1Configuration(unnamed)).issues.map(({ path, code }) => ({ path, code })),
        [{ path: 'appInbox.newLaneHeldRows', code: 'missing-property' }]
    );

    for (const [newLaneHeldRows, valid] of [[3, false], [4, true], [64, true], [65, false], [4.5, false]] as const) {
        const input = validDecodeApiV1ConfigurationInput();
        setPath(input.defaultsSource, 'appInbox.newLaneConcurrency', 4);
        setPath(input.defaultsSource, 'appInbox.newLaneHeldRows', newLaneHeldRows);
        if (valid) {
            assert.equal(decodeApiV1Configuration(input).appInbox.newLaneHeldRows, newLaneHeldRows);
            continue;
        }
        const error = captureConfigurationError(() => decodeApiV1Configuration(input));
        assert.equal(error.issues.some((issue) => issue.path === 'appInbox.newLaneHeldRows'), true, `${newLaneHeldRows}`);
    }

    const belowConcurrency = validDecodeApiV1ConfigurationInput();
    setPath(belowConcurrency.defaultsSource, 'appInbox.newLaneConcurrency', 8);
    setPath(belowConcurrency.defaultsSource, 'appInbox.newLaneHeldRows', 4);
    const error = captureConfigurationError(() => decodeApiV1Configuration(belowConcurrency));
    assert.deepEqual(
        error.issues.map(({ path, environmentName, code }) => ({ path, environmentName, code })),
        [{ path: 'appInbox.newLaneHeldRows', environmentName: 'RALLAR_APP_INBOX_NEW_LANE_HELD_ROWS', code: 'held-rows-below-concurrency' }]
    );
});

test('configuration decoder requires the RTT replan minimum layout age and bounds it by the largest age', () => {
    assert.equal(
        decodeApiV1Configuration(validDecodeApiV1ConfigurationInput()).topology.planning.rttReplanMinimumLayoutAgeMs,
        15_000
    );
    const unnamed = validDecodeApiV1ConfigurationInput();
    const unnamedPlanning = ((unnamed.defaultsSource as MutableApiV1ConfigurationSourceObject).topology as MutableApiV1ConfigurationSourceObject)
        .planning;
    delete (unnamedPlanning as MutableApiV1ConfigurationSourceObject).rttReplanMinimumLayoutAgeMs;
    assert.deepEqual(
        captureConfigurationError(() => decodeApiV1Configuration(unnamed)).issues.map(({ path, code }) => ({ path, code })),
        [{ path: 'topology.planning.rttReplanMinimumLayoutAgeMs', code: 'missing-property' }]
    );

    for (const [minimumLayoutAgeMs, valid] of [[-1, false], [0, true], [120_000, true], [120_001, false], [1.5, false]] as const) {
        const input = validDecodeApiV1ConfigurationInput();
        setPath(input.defaultsSource, 'topology.planning.rttReplanMinimumLayoutAgeMs', minimumLayoutAgeMs);
        if (valid) {
            assert.equal(decodeApiV1Configuration(input).topology.planning.rttReplanMinimumLayoutAgeMs, minimumLayoutAgeMs);
            continue;
        }
        const error = captureConfigurationError(() => decodeApiV1Configuration(input));
        assert.deepEqual(
            error.issues.map(({ path }) => path),
            ['topology.planning.rttReplanMinimumLayoutAgeMs'],
            `${minimumLayoutAgeMs}`
        );
    }
});

test('configuration decoder requires the heap sample interval and bounds it from one second to one hour', () => {
    assert.equal(decodeApiV1Configuration(validDecodeApiV1ConfigurationInput()).observability.heapSampleIntervalMs, 30_000);
    const unnamed = validDecodeApiV1ConfigurationInput();
    const unnamedObservability = (unnamed.defaultsSource as MutableApiV1ConfigurationSourceObject).observability;
    delete (unnamedObservability as MutableApiV1ConfigurationSourceObject).heapSampleIntervalMs;
    assert.deepEqual(
        captureConfigurationError(() => decodeApiV1Configuration(unnamed)).issues.map(({ path, code }) => ({ path, code })),
        [{ path: 'observability.heapSampleIntervalMs', code: 'missing-property' }]
    );

    for (const [intervalMs, valid] of [[999, false], [1_000, true], [3_600_000, true], [3_600_001, false], [1_000.5, false]] as const) {
        const input = validDecodeApiV1ConfigurationInput();
        setPath(input.defaultsSource, 'observability.heapSampleIntervalMs', intervalMs);
        if (valid) {
            assert.equal(decodeApiV1Configuration(input).observability.heapSampleIntervalMs, intervalMs);
            continue;
        }
        const error = captureConfigurationError(() => decodeApiV1Configuration(input));
        assert.deepEqual(error.issues.map(({ path }) => path), ['observability.heapSampleIntervalMs'], `${intervalMs}`);
    }
});

test('configuration decoder requires the disconnected client session retention and bounds it by the auth session TTL', () => {
    assert.equal(decodeApiV1Configuration(validDecodeApiV1ConfigurationInput()).clientSessions.disconnectedRetentionMs, 604_800_000);
    const unnamed = validDecodeApiV1ConfigurationInput();
    const unnamedClientSessions = (unnamed.defaultsSource as MutableApiV1ConfigurationSourceObject).clientSessions;
    delete (unnamedClientSessions as MutableApiV1ConfigurationSourceObject).disconnectedRetentionMs;
    assert.deepEqual(
        captureConfigurationError(() => decodeApiV1Configuration(unnamed)).issues.map(({ path, code }) => ({ path, code })),
        [{ path: 'clientSessions.disconnectedRetentionMs', code: 'missing-property' }]
    );

    for (const [retentionMs, valid] of [[0, false], [1, true], [2_592_000_000, true], [2_592_000_001, false], [1.5, false]] as const) {
        const input = validDecodeApiV1ConfigurationInput();
        setPath(input.defaultsSource, 'authentication.sessionTtlMs', 2_592_000_000);
        setPath(input.defaultsSource, 'clientSessions.disconnectedRetentionMs', retentionMs);
        if (valid) {
            assert.equal(decodeApiV1Configuration(input).clientSessions.disconnectedRetentionMs, retentionMs);
            continue;
        }
        const error = captureConfigurationError(() => decodeApiV1Configuration(input));
        assert.equal(
            error.issues.some((issue) => issue.path === 'clientSessions.disconnectedRetentionMs'),
            true,
            `${retentionMs}`
        );
    }

    const beyondSessionTtl = validDecodeApiV1ConfigurationInput();
    setPath(beyondSessionTtl.environmentSource, 'clientSessions.disconnectedRetentionMs', 2_592_000_001);
    const error = captureConfigurationError(() => decodeApiV1Configuration(beyondSessionTtl));
    assert.deepEqual(
        error.issues.map(({ path, environmentName, code }) => ({ path, environmentName, code })),
        [{
            path: 'clientSessions.disconnectedRetentionMs',
            environmentName: 'RALLAR_CLIENT_SESSION_DISCONNECTED_RETENTION_MS',
            code: 'retention-exceeds-session-ttl'
        }]
    );
});

test('configuration decoder requires the finished AppInbox retention and bounds it from one hour to thirty days', () => {
    assert.equal(decodeApiV1Configuration(validDecodeApiV1ConfigurationInput()).appInbox.finishedRetentionMs, 86_400_000);
    const unnamed = validDecodeApiV1ConfigurationInput();
    delete ((unnamed.defaultsSource as MutableApiV1ConfigurationSourceObject).appInbox as MutableApiV1ConfigurationSourceObject)
        .finishedRetentionMs;
    assert.deepEqual(
        captureConfigurationError(() => decodeApiV1Configuration(unnamed)).issues.map(({ path, code }) => ({ path, code })),
        [{ path: 'appInbox.finishedRetentionMs', code: 'missing-property' }]
    );

    for (
        const [retentionMs, valid] of [
            [3_599_999, false],
            [3_600_000, true],
            [2_592_000_000, true],
            [2_592_000_001, false],
            [3_600_000.5, false]
        ] as const
    ) {
        const input = validDecodeApiV1ConfigurationInput();
        setPath(input.environmentSource, 'appInbox.finishedRetentionMs', retentionMs);
        setPath(input.environmentSource, 'stateEventRetention.heartbeatMs', 2_678_400_000);
        if (valid) {
            assert.equal(decodeApiV1Configuration(input).appInbox.finishedRetentionMs, retentionMs);
            continue;
        }
        const error = captureConfigurationError(() => decodeApiV1Configuration(input));
        assert.deepEqual(
            error.issues.map(({ path, environmentName }) => ({ path, environmentName })),
            [{ path: 'appInbox.finishedRetentionMs', environmentName: 'RALLAR_APP_INBOX_FINISHED_RETENTION_MS' }],
            `${retentionMs}`
        );
    }
});

test('configuration decoder refuses a state event limit less than a day longer than the finished AppInbox retention', () => {
    const DAY_MS = 86_400_000;
    for (const field of ['historyMs', 'heartbeatMs'] as const) {
        const path = `stateEventRetention.${field}`;
        const input = validDecodeApiV1ConfigurationInput();
        setPath(input.environmentSource, 'appInbox.finishedRetentionMs', DAY_MS);
        setPath(input.environmentSource, path, 2 * DAY_MS);
        assert.equal(decodeApiV1Configuration(input).stateEventRetention[field], 2 * DAY_MS);

        setPath(input.environmentSource, path, 2 * DAY_MS - 1);
        assert.deepEqual(
            captureConfigurationError(() => decodeApiV1Configuration(input)).issues.map((issue) => [issue.path, issue.code]),
            [[path, 'retention-too-close-to-receipts']]
        );
    }
});

test('reads the replaced-layout overlap the defaults state', async () => {
    const input = validDecodeApiV1ConfigurationInput();
    input.defaultsSource = await readJsonResource('defaults-config.json');

    const configuration = decodeApiV1Configuration(input);

    assert.equal(configuration.publicApi.rtcReplacedLayoutOverlapMs, 15_000);
});

test('accepts an overlap of zero, which keeps routing on the accepted layout alone', () => {
    const input = validDecodeApiV1ConfigurationInput();
    setPath(input.defaultsSource, 'publicApi.rtcReplacedLayoutOverlapMs', 0);

    const configuration = decodeApiV1Configuration(input);

    assert.equal(configuration.publicApi.rtcReplacedLayoutOverlapMs, 0);
});

test('refuses an overlap above the browser\'s connection grace or below zero', () => {
    for (const invalid of [15_001, -1]) {
        const input = validDecodeApiV1ConfigurationInput();
        setPath(input.defaultsSource, 'publicApi.rtcReplacedLayoutOverlapMs', invalid);

        const error = captureConfigurationError(() => decodeApiV1Configuration(input));

        assert.equal(
            error.issues.some((issue) => issue.path === 'publicApi.rtcReplacedLayoutOverlapMs'),
            true,
            `an overlap of ${invalid} is refused`
        );
    }
});
