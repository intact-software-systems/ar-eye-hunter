import { DEFAULT_SERVER_SHUTDOWN_DEADLINE_MS } from '@shared-server/process/default-server-shutdown-deadline-ms.ts';
import {
    MAX_APP_INBOX_FINISHED_RETENTION_MS,
    MIN_APP_INBOX_FINISHED_RETENTION_MS
} from '@shared-server/rallar-system/app-inbox/app-inbox-options.ts';
import { decodeWebPushCredentials } from '@shared-server/rallar-system/room-events/event-web-push.ts';
import type { StateEventRetention } from '@shared-server/rallar-system/state-events/retention/state-event-retention.ts';
import { MAX_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS } from '@shared-server/rallar-system/topology/planning/resolve-rtt-replan-promotion.ts';
import { MAX_RTC_REPLACED_LAYOUT_OVERLAP_MS } from '@shared/api/api-config.ts';
import { API_MUTATION_COMPLETION_WAIT_MAX_ELAPSED_MS } from '@shared/api/mutation/api-mutation-completion-wait-max-elapsed-ms.ts';
import { decodeRallarCrdtDocumentTypePolicies } from '@shared/crdt/mod.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';
import { orderCrdtDocumentPolicies } from '../crdt/order-crdt-document-policies.ts';
import { decodeApiV1Nearby } from '../nearby/decode-api-v1-nearby.ts';
import { decodeApiV1Group } from './decode-api-v1-group.ts';
import { decodeApiV1Matchmaking } from './decode-api-v1-matchmaking.ts';
import { decodeApiV1PlatformBuild } from './decode-api-v1-platform-build.ts';
import { decodeApiV1Tournaments } from './decode-api-v1-tournaments.ts';

import type {
    ApiV1AppInboxConfiguration,
    ApiV1AuthenticationConfiguration,
    ApiV1BlackBoxConfiguration,
    ApiV1CircuitBreakerConfiguration,
    ApiV1ClientSessionsConfiguration,
    ApiV1Configuration,
    ApiV1CrdtConfiguration,
    ApiV1DatabaseConfiguration,
    ApiV1DatabasePoolConfiguration,
    ApiV1FriendsConfiguration,
    ApiV1HttpConfiguration,
    ApiV1IceConfiguration,
    ApiV1ObservabilityConfiguration,
    ApiV1OperatorTokenConfiguration,
    ApiV1PartiesConfiguration,
    ApiV1PGliteEvidenceConfiguration,
    ApiV1PublicApiConfiguration,
    ApiV1ReplicaLinkConfiguration,
    ApiV1StateApiConfiguration,
    ApiV1TopologyConfiguration
} from './api-v1-configuration.ts';
import { computeApiReplicaLimitShare } from './compute-api-replica-limit-share.ts';
import {
    readApiV1ConfigurationDecodedSources,
    type DecodeApiV1ConfigurationInput
} from './decode-api-v1-configuration-source.ts';
import { ApiV1ConfigurationStructuredValueDecoder } from './decode-api-v1-configuration-structured-values.ts';
import { decodeApiV1ConfigurationUrl, requireApiV1DatabaseUrl } from './decode-api-v1-configuration-urls.ts';
import {
    ApiV1ConfigurationValueDecoder,
    readApiV1ConfigurationSecrets,
    type ApiV1ConfigurationSecrets
} from './decode-api-v1-configuration-values.ts';
import { decodeApiV1RoomWsTopics } from './decode-api-v1-room-ws-topics.ts';
import { decodeApiV1WsCapacityLimits } from './decode-api-v1-ws-capacity-limits.ts';
import { validateApiV1ConfigurationInvariants } from './validate-api-v1-configuration-invariants.ts';

const ALL_INTERFACES_HOSTNAME = '0.0.0.0';
/** Only characters that a link's fragment carries unchanged. */
const INVITATION_CODE_PATTERN = /^[A-Za-z0-9._-]{12,128}$/;
const MAX_TIMER_DELAY_MS = 2_147_483_647;
const REPLICA_LINK_SETTING_PATHS = [
    'replicaLink.listenHostname',
    'replicaLink.listenPort',
    'replicaLink.advertisedAddress',
    'replicaLink.certificatePath',
    'replicaLink.privateKeyPath',
    'replicaLink.certificateAuthorityPath'
] as const;

export type { DecodeApiV1ConfigurationInput } from './decode-api-v1-configuration-source.ts';

function readWebPush(raw: string | undefined, decoder: ApiV1ConfigurationValueDecoder) {
    if (raw === undefined) {
        return null;
    }
    try {
        return decodeWebPushCredentials(raw);
    }
    catch {
        decoder.secretIssue('webPushVapid', 'invalid-secret', 'Invalid Web Push VAPID configuration.');
        return null;
    }
}

export function decodeApiV1Configuration(
    input: DecodeApiV1ConfigurationInput
): ApiV1Configuration {
    const decodedSources = readApiV1ConfigurationDecodedSources(input);
    const decoder = new ApiV1ConfigurationValueDecoder(
        decodedSources.sources,
        decodedSources.issues
    );
    const structuredValues = new ApiV1ConfigurationStructuredValueDecoder(decoder);
    const secrets = readApiV1ConfigurationSecrets(input.secretsSource, decoder);

    const bundledClients = structuredValues.staticClients(input.staticClientsSource);
    const authentication = decodeAuthentication({
        values: decoder,
        structuredValues,
        secrets,
        bundledClients,
        hardwareConcurrency: input.hardwareConcurrency
    });
    const roomWsTopics = decodeApiV1RoomWsTopics(decoder);
    const database = decodeDatabase(decoder, secrets);
    const configuration: ApiV1Configuration = {
        nearby: decodeApiV1Nearby(secrets.nearby, decoder),
        webPush: readWebPush(secrets.webPushVapid, decoder),
        profile: decodeProfile(decoder, structuredValues, input),
        http: decodeHttp(decoder, structuredValues),
        publicApi: decodePublicApi(decoder),
        database,
        authentication,
        clientSessions: decodeClientSessions(decoder, authentication),
        stateEventRetention: decodeStateEventRetention(decoder),
        stateApi: decodeStateApi(decoder),
        group: decodeApiV1Group(decoder),
        friends: decodeFriends(decoder),
        matchmaking: decodeApiV1Matchmaking(decoder),
        tournaments: decodeApiV1Tournaments(decoder),
        parties: decodeParties(decoder),
        topology: decodeTopology(decoder),
        appInbox: decodeAppInbox(decoder),
        ice: decodeIce(decoder, secrets),
        crdt: decodeCrdt(decoder),
        grantedWsTopics: roomWsTopics.grantedWsTopics,
        roomScopedWsTopics: roomWsTopics.roomScopedWsTopics,
        wsCapacityLimits: decodeWsCapacityLimits(decoder),
        blackBox: decodeBlackBox(decoder, structuredValues, secrets),
        observability: decodeObservability(decoder),
        replicaLink: decodeReplicaLink(decoder, database.pubSub)
    };
    validateApiV1ConfigurationInvariants(decoder, {
        ...configuration,
        profileName: configuration.profile.name,
        productionHardening: configuration.profile.productionHardening,
        bundledClientIds: bundledClients.map((client) => client.clientId)
    });
    decoder.throwIfIssues();
    return configuration;
}

function decodeProfile(
    decoder: ApiV1ConfigurationValueDecoder,
    structuredValues: ApiV1ConfigurationStructuredValueDecoder,
    input: DecodeApiV1ConfigurationInput
): ApiV1Configuration['profile'] {
    const profileName = decoder.profileName(input.profileName);
    const configuredProductionHardening = decoder.boolean('profile.productionHardening');
    const productionHardening = profileName === 'prod-hardened';
    if (configuredProductionHardening !== productionHardening) {
        decoder.invariant(
            'profile.productionHardening',
            'profile-hardening-mismatch',
            'Production hardening must match the selected profile.'
        );
    }
    const appliedEnvironmentOverrideNames = structuredValues.stringSet(
        'profile.appliedEnvironmentOverrideNames',
        input.appliedEnvironmentOverrideNames,
        'environment'
    );
    return { name: profileName, productionHardening, appliedEnvironmentOverrideNames };
}

function decodeHttp(
    decoder: ApiV1ConfigurationValueDecoder,
    structuredValues: ApiV1ConfigurationStructuredValueDecoder
): ApiV1HttpConfiguration {
    return {
        hostname: decodeHttpHostname(decoder),
        port: decoder.integer('http.port', 1, 65_535),
        replicaCount: decoder.replicaCount(),
        corsOrigins: structuredValues.originSet('http.corsOrigins'),
        preflightMaxAgeSeconds: decoder.integer('http.preflightMaxAgeSeconds', 0),
        shutdownDeadlineMs: decodeShutdownDeadlineMs(decoder),
        webSocketCompression: decoder.enumeration(
            'http.webSocketCompression',
            ['dedicated', 'shared', 'off'] as const
        )
    };
}

/**
 * Local dev, CI and containers reach the server on every interface, as Bun binds by default; a host that fronts the
 * server with its own proxy names its loopback address instead.
 */
function decodeHttpHostname(values: ApiV1ConfigurationValueDecoder): string {
    const path = 'http.hostname';
    return values.hasValue(path) ? values.nonEmptyString(path) : ALL_INTERFACES_HOSTNAME;
}

/** The hosted units name the deadline; elsewhere the Bun servers share one default. */
function decodeShutdownDeadlineMs(values: ApiV1ConfigurationValueDecoder): number {
    const path = 'http.shutdownDeadlineMs';
    return values.hasValue(path) ? values.integer(path, 1) : DEFAULT_SERVER_SHUTDOWN_DEADLINE_MS;
}

function decodePublicApi(
    decoder: ApiV1ConfigurationValueDecoder
): ApiV1PublicApiConfiguration {
    return {
        ...(decoder.hasValue('publicApi.clockPeerId')
            ? { clockPeerId: decoder.nonEmptyString('publicApi.clockPeerId') }
            : {}),
        apiBaseUrl: decodeApiV1ConfigurationUrl(decoder, 'publicApi.apiBaseUrl', [
            'http:',
            'https:'
        ]),
        wsBaseUrl: decodeApiV1ConfigurationUrl(decoder, 'publicApi.wsBaseUrl', [
            'ws:',
            'wss:'
        ]),
        rtcReplacedLayoutOverlapMs: decoder.integer(
            'publicApi.rtcReplacedLayoutOverlapMs',
            0,
            MAX_RTC_REPLACED_LAYOUT_OVERLAP_MS
        ),
        build: decodeApiV1PlatformBuild(decoder)
    };
}

function decodeDatabase(
    decoder: ApiV1ConfigurationValueDecoder,
    secrets: ApiV1ConfigurationSecrets
): ApiV1DatabaseConfiguration {
    const mode = decoder.enumeration(
        'database.mode',
        ['postgres', 'pglite-file', 'pglite-memory'] as const
    );
    const schemaInitialization = decoder.enumeration(
        'database.schemaInitialization',
        ['auto', 'disabled'] as const
    );
    const pubSub = decoder.enumeration(
        'database.pubSub',
        ['postgres', 'local', 'disabled'] as const
    );
    const applicationPool = {
        ...decodeDatabasePool(decoder, 'database.applicationPool'),
        statementTimeoutMs: decoder.integer('database.applicationPool.statementTimeoutMs', 0, 2_147_483_647),
        idleInTransactionTimeoutMs: decoder.integer(
            'database.applicationPool.idleInTransactionTimeoutMs',
            0,
            2_147_483_647
        )
    };
    const listenerPool = decodeDatabasePool(decoder, 'database.listenerPool');

    if (mode === 'postgres') {
        return decodePostgresDatabase(decoder, secrets, {
            schemaInitialization,
            pubSub,
            applicationPool,
            listenerPool
        });
    }
    return decodePGliteDatabase(decoder, { mode, schemaInitialization, pubSub, applicationPool, listenerPool });
}

interface DatabaseConfigurationSources {
    readonly schemaInitialization: 'auto' | 'disabled';
    readonly pubSub: 'postgres' | 'local' | 'disabled';
    readonly applicationPool: ApiV1DatabaseConfiguration['applicationPool'];
    readonly listenerPool: ApiV1DatabasePoolConfiguration;
}

function decodePostgresDatabase(
    decoder: ApiV1ConfigurationValueDecoder,
    secrets: ApiV1ConfigurationSecrets,
    sources: DatabaseConfigurationSources
): ApiV1DatabaseConfiguration {
    const { schemaInitialization, pubSub, applicationPool, listenerPool } = sources;
    const url = requireApiV1DatabaseUrl(decoder, secrets.databaseUrl);
    if (schemaInitialization !== 'disabled') {
        decoder.invariant(
            'database.schemaInitialization',
            'postgres-schema-initialization',
            'PostgreSQL requires disabled application schema initialization.'
        );
    }
    if (pubSub !== 'postgres' && pubSub !== 'disabled') {
        decoder.invariant(
            'database.pubSub',
            'postgres-pub-sub',
            'PostgreSQL permits only postgres or disabled pub/sub.'
        );
    }
    if (decoder.hasExplicitOverlay('database.dataDirectory')) {
        decoder.invariant(
            'database.dataDirectory',
            'postgres-data-directory',
            'PostgreSQL does not accept a PGlite data directory.'
        );
    }
    return {
        mode: 'postgres',
        url,
        schemaInitialization: 'disabled',
        pubSub: pubSub === 'disabled' ? 'disabled' : 'postgres',
        applicationPool,
        listenerPool
    };
}

function decodePGliteDatabase(
    decoder: ApiV1ConfigurationValueDecoder,
    sources: DatabaseConfigurationSources & { readonly mode: 'pglite-file' | 'pglite-memory'; }
): ApiV1DatabaseConfiguration {
    const { mode, schemaInitialization, pubSub, applicationPool, listenerPool } = sources;
    const dataDirectory = decoder.nonEmptyString('database.dataDirectory');
    if (pubSub !== 'local' && pubSub !== 'disabled') {
        decoder.invariant(
            'database.pubSub',
            'pglite-pub-sub',
            'PGlite permits only local or disabled pub/sub.'
        );
    }
    if (mode === 'pglite-file') {
        if (dataDirectory === 'memory://') {
            decoder.invariant(
                'database.dataDirectory',
                'pglite-file-directory',
                'PGlite file mode requires a non-memory data directory.'
            );
        }
        return {
            mode,
            dataDirectory,
            schemaInitialization,
            pubSub: pubSub === 'disabled' ? 'disabled' : 'local',
            applicationPool,
            listenerPool
        };
    }
    if (dataDirectory !== 'memory://') {
        decoder.invariant(
            'database.dataDirectory',
            'pglite-memory-directory',
            'PGlite memory mode requires the memory:// data directory.'
        );
    }
    return {
        mode: 'pglite-memory',
        dataDirectory: 'memory://',
        schemaInitialization,
        pubSub: pubSub === 'disabled' ? 'disabled' : 'local',
        applicationPool,
        listenerPool
    };
}

/** No committed profile names the bound: it follows the host unless a source names one. */
function decodePasswordDerivationBound(
    values: ApiV1ConfigurationValueDecoder,
    hardwareConcurrency: number
): number {
    const path = 'authentication.maxConcurrentPasswordDerivations';
    if (values.hasValue(path)) {
        return values.integer(path, 1);
    }
    if (!Number.isSafeInteger(hardwareConcurrency) || hardwareConcurrency < 1) {
        values.sourceIssue(
            path,
            'invalid-host-concurrency',
            'Host logical core count must be a positive safe integer.'
        );
        return 1;
    }
    return Math.max(1, hardwareConcurrency - 1);
}

/** No committed resource names the wait: a mutation client derives its own budget from the same shared ceiling. */
function decodeCompletionWaitMaxElapsedMs(values: ApiV1ConfigurationValueDecoder): number {
    const path = 'appInbox.completionWait.maxElapsedMs';
    return values.hasValue(path) ? values.integer(path, 0) : API_MUTATION_COMPLETION_WAIT_MAX_ELAPSED_MS;
}

function decodeDatabasePool(
    decoder: ApiV1ConfigurationValueDecoder,
    path: 'database.applicationPool' | 'database.listenerPool'
): ApiV1DatabasePoolConfiguration {
    return {
        maxConnections: decoder.integer(`${path}.maxConnections`, 1),
        idleTimeoutSeconds: decoder.integer(`${path}.idleTimeoutSeconds`, 0)
    };
}

interface DecodeAuthenticationInput {
    readonly values: ApiV1ConfigurationValueDecoder;
    readonly structuredValues: ApiV1ConfigurationStructuredValueDecoder;
    readonly secrets: ApiV1ConfigurationSecrets;
    readonly bundledClients: ApiV1AuthenticationConfiguration['staticClients'];
    readonly hardwareConcurrency: number;
}

function decodeAuthentication(
    input: DecodeAuthenticationInput
): ApiV1AuthenticationConfiguration {
    const staticClientsMode = input.values.enumeration(
        'authentication.staticClientsMode',
        ['demo', 'disabled'] as const
    );
    return {
        registrationMode: input.values.enumeration(
            'authentication.registrationMode',
            ['public', 'invitation', 'admin'] as const
        ),
        registrationInvitationCode: decodeRegistrationInvitationCode(input.values, input.secrets),
        staticClientsMode,
        staticClients: staticClientsMode === 'demo' ? input.bundledClients : [],
        refusedClientIds: staticClientsMode === 'demo' ? [] : input.bundledClients.map((client) => client.clientId),
        adminClientIds: input.structuredValues.stringSet('authentication.adminClientIds'),
        credentialSecret: input.values.requireSecret(
            'authenticationCredentialSecret',
            input.secrets.authenticationCredentialSecret
        ),
        sessionTtlMs: input.values.integer('authentication.sessionTtlMs', 1),
        webSocketTicketTtlMs: input.values.integer('authentication.webSocketTicketTtlMs', 1),
        agentSessionTicketTtlMs: input.values.integer('authentication.agentSessionTicketTtlMs', 1),
        maxConcurrentPasswordDerivations: computeApiReplicaLimitShare(
            decodePasswordDerivationBound(input.values, input.hardwareConcurrency),
            input.values.replicaCount()
        ),
        rateLimits: {
            windowMs: input.values.integer('authentication.rateLimits.windowMs', 1),
            loginIp: input.values.replicaLimitShare('authentication.rateLimits.loginIp', 1),
            loginUsername: input.values.replicaLimitShare('authentication.rateLimits.loginUsername', 1),
            registrationIp: input.values.replicaLimitShare('authentication.rateLimits.registrationIp', 1),
            registrationUsername: input.values.replicaLimitShare('authentication.rateLimits.registrationUsername', 1),
            webSocketTicket: input.values.replicaLimitShare('authentication.rateLimits.webSocketTicket', 1)
        }
    };
}

function decodeRegistrationInvitationCode(
    values: ApiV1ConfigurationValueDecoder,
    { registrationInvitationCode }: ApiV1ConfigurationSecrets
): string | null {
    if (registrationInvitationCode === undefined) {
        return null;
    }
    if (!INVITATION_CODE_PATTERN.test(registrationInvitationCode)) {
        values.secretIssue(
            'registrationInvitationCode',
            'invalid-invitation-code',
            'The invitation code must have 12 to 128 letters, digits, dots, dashes or underscores.'
        );
        return null;
    }
    return registrationInvitationCode;
}

function decodeClientSessions(
    decoder: ApiV1ConfigurationValueDecoder,
    authentication: Pick<ApiV1AuthenticationConfiguration, 'sessionTtlMs'>
): ApiV1ClientSessionsConfiguration {
    const path = 'clientSessions.disconnectedRetentionMs';
    const disconnectedRetentionMs = decoder.integer(path, 1);
    if (decoder.isValid(path, 'authentication.sessionTtlMs') && disconnectedRetentionMs > authentication.sessionTtlMs) {
        decoder.invariant(
            path,
            'retention-exceeds-session-ttl',
            'A disconnected client session must not outlive the auth session TTL.'
        );
    }
    return { disconnectedRetentionMs };
}

function decodeStateEventRetention(decoder: ApiV1ConfigurationValueDecoder): StateEventRetention.Limits {
    return {
        historyMs: decoder.integer('stateEventRetention.historyMs', 1),
        heartbeatMs: decoder.integer('stateEventRetention.heartbeatMs', 1)
    };
}

function decodeStateApi(
    decoder: ApiV1ConfigurationValueDecoder
): ApiV1StateApiConfiguration {
    return {
        strictReadAuthorization: decoder.boolean('stateApi.strictReadAuthorization'),
        rateLimits: {
            windowMs: decoder.integer('stateApi.rateLimits.windowMs', 1),
            request: decoder.replicaLimitShare('stateApi.rateLimits.request', 1),
            eventList: decoder.replicaLimitShare('stateApi.rateLimits.eventList', 1),
            refusedLogin: decoder.replicaLimitShare('stateApi.rateLimits.refusedLogin', 1)
        },
        circuitBreaker: decodeCircuitBreaker(decoder, 'stateApi.circuitBreaker')
    };
}

function decodeCircuitBreaker(
    decoder: ApiV1ConfigurationValueDecoder,
    path: 'stateApi.circuitBreaker' | 'topology.queueResilience'
): ApiV1CircuitBreakerConfiguration {
    return {
        failureThreshold: decoder.integer(`${path}.failureThreshold`, 1),
        openDurationMs: decoder.integer(`${path}.openDurationMs`, 1),
        resetDurationMs: decoder.integer(`${path}.resetDurationMs`, 1),
        samplingDurationMs: decoder.integer(`${path}.samplingDurationMs`, 1)
    };
}

function decodeTopology(
    decoder: ApiV1ConfigurationValueDecoder
): ApiV1TopologyConfiguration {
    return {
        planning: decodeTopologyPlanning(decoder),
        recompute: {
            formationDebounceMs: decoder.integer(
                'topology.recompute.formationDebounceMs',
                0
            ),
            formationMaxWaitMs: decoder.integer('topology.recompute.formationMaxWaitMs', 0)
        },
        rttRefinement: {
            minIntervalMs: decoder.integer('topology.rttRefinement.minIntervalMs', 0),
            vivaldiDeltaThresholdMs: decoder.integer(
                'topology.rttRefinement.vivaldiDeltaThresholdMs',
                0
            )
        },
        replay: {
            mode: decoder.enumeration(
                'topology.replay.mode',
                ['enabled', 'disabled'] as const
            ),
            queueWorkers: decoder.enumeration(
                'topology.replay.queueWorkers',
                ['enabled', 'disabled'] as const
            )
        },
        queueResilience: decodeCircuitBreaker(decoder, 'topology.queueResilience'),
        delivery: decodeTopologyDelivery(decoder)
    };
}

function decodeTopologyPlanning(decoder: ApiV1ConfigurationValueDecoder): ApiV1TopologyConfiguration['planning'] {
    return {
        topologyKind: decoder.enumeration(
            'topology.planning.topologyKind',
            ['auto', 'star', 'tree', 'mesh'] as const
        ),
        degreeLimit: decoder.integer('topology.planning.degreeLimit', 1),
        rttReportingDegreeLimit: decoder.integer(
            'topology.planning.rttReportingDegreeLimit',
            1
        ),
        treeMinSize: decoder.integer('topology.planning.treeMinSize', 1),
        meshMinSize: decoder.integer('topology.planning.meshMinSize', 1),
        meshParamK: decoder.integer('topology.planning.meshParamK', 1),
        meshExitWidth: decoder.integer('topology.planning.meshExitWidth', 0),
        treeExitWidth: decoder.integer('topology.planning.treeExitWidth', 0),
        rttReplanMinimumLayoutAgeMs: decoder.integer(
            'topology.planning.rttReplanMinimumLayoutAgeMs',
            0,
            MAX_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS
        )
    };
}

function decodeTopologyDelivery(decoder: ApiV1ConfigurationValueDecoder): ApiV1TopologyConfiguration['delivery'] {
    return {
        publicationRetentionMs: decoder.integer(
            'topology.delivery.publicationRetentionMs',
            1
        ),
        heartbeatIntervalMs: decoder.integer(
            'topology.delivery.heartbeatIntervalMs',
            1
        ),
        leaseDurationMs: decoder.integer('topology.delivery.leaseDurationMs', 2, MAX_TIMER_DELAY_MS),
        antiEntropyIntervalMs: decoder.integer(
            'topology.delivery.antiEntropyIntervalMs',
            1
        ),
        pageSize: decoder.integer('topology.delivery.pageSize', 1),
        maxPagesPerTurn: decoder.integer('topology.delivery.maxPagesPerTurn', 1),
        maxEntriesPerTurn: decoder.integer(
            'topology.delivery.maxEntriesPerTurn',
            1
        ),
        compactionIntervalMs: decoder.integer(
            'topology.delivery.compactionIntervalMs',
            1
        ),
        compactionPageSize: decoder.integer(
            'topology.delivery.compactionPageSize',
            1
        ),
        reconnectBatchWindowMs: decoder.integer(
            'topology.delivery.reconnectBatchWindowMs',
            0
        ),
        consumerRetentionMs: decoder.integer(
            'topology.delivery.consumerRetentionMs',
            1
        )
    };
}

function decodeAppInbox(
    decoder: ApiV1ConfigurationValueDecoder
): ApiV1AppInboxConfiguration {
    const newLaneConcurrency = decoder.integer(
        'appInbox.newLaneConcurrency',
        1,
        InboxQueueReader.NEW_CONTEXTS_PER_PASS
    );
    return {
        retry: {
            maxAttempts: decoder.integer('appInbox.retry.maxAttempts', 1),
            maxDelayMs: decoder.integer('appInbox.retry.maxDelayMs', 1, MAX_APP_INBOX_FINISHED_RETENTION_MS),
            conflictMaxDelayMs: decoder.integer(
                'appInbox.retry.conflictMaxDelayMs',
                1,
                MAX_APP_INBOX_FINISHED_RETENTION_MS
            )
        },
        phaseTiming: decoder.boolean('appInbox.phaseTiming'),
        newLaneConcurrency,
        newLaneHeldRows: decodeAppInboxNewLaneHeldRows(decoder, newLaneConcurrency),
        completionWait: {
            maxElapsedMs: decodeCompletionWaitMaxElapsedMs(decoder),
            retryIntervalMs: decoder.integer(
                'appInbox.completionWait.retryIntervalMs',
                0
            ),
            maxRetryIntervalMs: decoder.integer(
                'appInbox.completionWait.maxRetryIntervalMs',
                0
            ),
            jitterRatio: decoder.ratio('appInbox.completionWait.jitterRatio')
        },
        finishedRetentionMs: decoder.integer(
            'appInbox.finishedRetentionMs',
            MIN_APP_INBOX_FINISHED_RETENTION_MS,
            MAX_APP_INBOX_FINISHED_RETENTION_MS
        )
    };
}

function decodeAppInboxNewLaneHeldRows(decoder: ApiV1ConfigurationValueDecoder, newLaneConcurrency: number): number {
    const path = 'appInbox.newLaneHeldRows';
    const newLaneHeldRows = decoder.integer(path, 1, InboxQueueReader.MAX_NEW_LANE_HELD_ROWS);
    if (decoder.isValid(path, 'appInbox.newLaneConcurrency') && newLaneHeldRows < newLaneConcurrency) {
        decoder.invariant(
            path,
            'held-rows-below-concurrency',
            'The flight must hold at least the NEW lane concurrency.'
        );
    }
    return newLaneHeldRows;
}

function decodeIce(
    decoder: ApiV1ConfigurationValueDecoder,
    secrets: ApiV1ConfigurationSecrets
): ApiV1IceConfiguration {
    const mode = decoder.enumeration('ice.mode', ['local', 'metered'] as const);
    const cacheTtlMs = decoder.integer('ice.cacheTtlMs', 1);
    const rateLimit = {
        windowMs: decoder.integer('ice.rateLimit.windowMs', 1),
        requests: decoder.replicaLimitShare('ice.rateLimit.requests', 1)
    };
    if (mode === 'metered') {
        return {
            mode,
            appName: decoder.nonEmptyString('ice.appName'),
            apiKey: decoder.requireSecret('meteredApiKey', secrets.meteredApiKey),
            region: decoder.nonEmptyString('ice.region'),
            cacheTtlMs,
            rateLimit
        };
    }
    if (decoder.hasValue('ice.appName')) {
        decoder.invariant(
            'ice.appName',
            'local-ice-field',
            'Local ICE does not accept a Metered provider app name.'
        );
    }
    if (secrets.meteredApiKey !== undefined) {
        decoder.invariant(
            'ice.apiKey',
            'local-ice-api-key',
            'Local ICE does not accept a Metered API key.'
        );
    }
    return { mode: 'local', cacheTtlMs, rateLimit };
}

function decodeCrdt(
    decoder: ApiV1ConfigurationValueDecoder
): ApiV1CrdtConfiguration {
    const value = decoder.sourceValue('crdt.documentTypePolicies');
    try {
        const policies = decodeRallarCrdtDocumentTypePolicies(value);
        const documentTypePolicies = orderCrdtDocumentPolicies(policies);
        if (!documentTypePolicies) {
            decoder.sourceIssue(
                'crdt.documentTypePolicies',
                'duplicate-policy',
                'CRDT document type policies must not contain duplicate scopes.'
            );
            return { documentTypePolicies: [] };
        }
        return { documentTypePolicies };
    }
    catch {
        decoder.sourceIssue(
            'crdt.documentTypePolicies',
            'invalid-crdt-policy',
            'CRDT document type policies are invalid.'
        );
        return { documentTypePolicies: [] };
    }
}

function decodeWsCapacityLimits(
    decoder: ApiV1ConfigurationValueDecoder
): ApiV1Configuration['wsCapacityLimits'] {
    const decoded = decodeApiV1WsCapacityLimits(decoder.sourceValue('wsCapacityLimits'));
    if (decoded.left) {
        decoder.sourceIssue(
            'wsCapacityLimits',
            'invalid-ws-capacity-limits',
            `WS capacity limits are invalid: ${decoded.left.map((issue) => `${issue.path} ${issue.code}`).join(', ')}.`
        );
        return WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS;
    }
    return decoded.right!;
}

function decodeBlackBox(
    decoder: ApiV1ConfigurationValueDecoder,
    structuredValues: ApiV1ConfigurationStructuredValueDecoder,
    secrets: ApiV1ConfigurationSecrets
): ApiV1BlackBoxConfiguration {
    const operatorMode = decoder.enumeration(
        'blackBox.operatorToken.mode',
        ['disabled', 'enabled'] as const
    );
    const allowedClientIds = structuredValues.stringSet(
        'blackBox.operatorToken.allowedClientIds'
    );
    const ttlMs = decoder.integer('blackBox.operatorToken.ttlMs', 1);
    const operatorToken: ApiV1OperatorTokenConfiguration = operatorMode === 'enabled'
        ? {
            mode: 'enabled',
            allowedClientIds,
            ttlMs,
            secret: decoder.requireSecret(
                'blackBoxOperatorTokenSecret',
                secrets.blackBoxOperatorTokenSecret
            )
        }
        : { mode: 'disabled', allowedClientIds, ttlMs };

    const evidenceMode = decoder.enumeration(
        'blackBox.pgliteEvidence.mode',
        ['disabled', 'directory'] as const
    );
    const pollIntervalMs = decoder.integer(
        'blackBox.pgliteEvidence.pollIntervalMs',
        1
    );
    const pgliteEvidence: ApiV1PGliteEvidenceConfiguration = evidenceMode === 'directory'
        ? {
            mode: 'directory',
            directory: decoder.nonEmptyString('blackBox.pgliteEvidence.directory'),
            pollIntervalMs
        }
        : { mode: 'disabled', pollIntervalMs };
    if (
        evidenceMode === 'disabled' &&
        decoder.hasValue('blackBox.pgliteEvidence.directory')
    ) {
        decoder.invariant(
            'blackBox.pgliteEvidence.directory',
            'disabled-evidence-directory',
            'Disabled PGlite evidence does not accept a directory.'
        );
    }
    return { operatorToken, pgliteEvidence };
}

function decodeObservability(
    decoder: ApiV1ConfigurationValueDecoder
): ApiV1ObservabilityConfiguration {
    return {
        timingLogs: decoder.boolean('observability.timingLogs'),
        heapSampleIntervalMs: decoder.integer('observability.heapSampleIntervalMs', 1_000, 3_600_000),
        startupSummary: decoder.boolean('observability.startupSummary')
    };
}

function decodeFriends(decoder: ApiV1ConfigurationValueDecoder): ApiV1FriendsConfiguration {
    return {
        maxContacts: decoder.integer('friends.maxContacts', 1, 1000),
        maxInvitations: decoder.integer('friends.maxInvitations', 1, 1000),
        invitationLifetimeMs: decoder.integer('friends.invitationLifetimeMs', 1, 2_592_000_000),
        rateLimit: {
            windowMs: decoder.integer('friends.rateLimit.windowMs', 1, 3_600_000),
            requests: decoder.replicaLimitShare('friends.rateLimit.requests', 1, 10_000)
        }
    };
}

function decodeParties(decoder: ApiV1ConfigurationValueDecoder): ApiV1PartiesConfiguration {
    return {
        maxInvitations: decoder.integer('parties.maxInvitations', 1, 256),
        invitationLifetimeMs: decoder.integer('parties.invitationLifetimeMs', 1000, 86400000),
        rateLimit: {
            windowMs: decoder.integer('parties.rateLimit.windowMs', 1, 3600000),
            requests: decoder.replicaLimitShare('parties.rateLimit.requests', 1, 10000)
        }
    };
}

/**
 * PostgreSQL pub/sub and any of the six settings ask for the links, and then each one missing is an issue of its own:
 * a process that others run beside must not start without its links, which alone carry an RTC signal to them.
 */
function decodeReplicaLink(
    decoder: ApiV1ConfigurationValueDecoder,
    pubSub: ApiV1DatabaseConfiguration['pubSub']
): ApiV1ReplicaLinkConfiguration {
    const given = REPLICA_LINK_SETTING_PATHS.filter((path) => decoder.hasValue(path));
    if (given.length === 0 && pubSub !== 'postgres') {
        return { mode: 'disabled' };
    }
    for (const path of REPLICA_LINK_SETTING_PATHS.filter((candidate) => !given.includes(candidate))) {
        decoder.invariant(
            path,
            'incomplete-replica-link',
            'Replica links need all six of their settings, which RALLAR_DB_PUBSUB=postgres requires.'
        );
    }
    if (given.length < REPLICA_LINK_SETTING_PATHS.length) {
        return { mode: 'disabled' };
    }
    const advertisedAddress = decoder.nonEmptyString('replicaLink.advertisedAddress');
    if (!URL.canParse(advertisedAddress) || new URL(advertisedAddress).protocol !== 'wss:') {
        decoder.invariant(
            'replicaLink.advertisedAddress',
            'replica-link-address-not-wss',
            'The advertised replica link address must be a wss: URL.'
        );
    }
    return {
        mode: 'mutual-tls',
        listenHostname: decoder.nonEmptyString('replicaLink.listenHostname'),
        listenPort: decoder.integer('replicaLink.listenPort', 1, 65_535),
        advertisedAddress,
        certificatePath: decoder.nonEmptyString('replicaLink.certificatePath'),
        privateKeyPath: decoder.nonEmptyString('replicaLink.privateKeyPath'),
        certificateAuthorityPath: decoder.nonEmptyString('replicaLink.certificateAuthorityPath')
    };
}
