import type { ApiV1ConfigurationIssue, ApiV1ConfigurationIssueSource } from './api-v1-configuration-error.ts';

export type ApiV1ConfigurationSourceValue =
    | null
    | boolean
    | number
    | string
    | ApiV1ConfigurationSourceArray
    | ApiV1ConfigurationSourceObject;

export interface ApiV1ConfigurationSourceArray extends ReadonlyArray<ApiV1ConfigurationSourceValue> {}

export interface ApiV1ConfigurationSourceObject {
    readonly [key: string]: ApiV1ConfigurationSourceValue | undefined;
}

export interface DecodeApiV1ConfigurationInput {
    /** The host's logical cores: the password derivation bound keeps one free for the JS thread unless a source names a bound. */
    readonly hardwareConcurrency: number;
    readonly profileName: ApiV1ConfigurationSourceValue | undefined;
    readonly defaultsSource: ApiV1ConfigurationSourceValue | undefined;
    readonly profileSource: ApiV1ConfigurationSourceValue | undefined;
    readonly environmentSource: ApiV1ConfigurationSourceValue | undefined;
    readonly appliedEnvironmentOverrideNames: ApiV1ConfigurationSourceValue | undefined;
    readonly secretsSource: ApiV1ConfigurationSourceValue | undefined;
    readonly staticClientsSource: ApiV1ConfigurationSourceValue | undefined;
}

export interface ApiV1ConfigurationSource {
    readonly name: 'defaults' | 'profile' | 'environment';
    readonly value: ApiV1ConfigurationSourceObject;
}

export interface ApiV1ConfigurationSourcePathValue {
    readonly found: boolean;
    readonly blocked: boolean;
    readonly value: ApiV1ConfigurationSourceValue | undefined;
}

export interface ApiV1ConfigurationResolvedSourceValue extends ApiV1ConfigurationSourcePathValue {
    readonly source: 'defaults' | 'profile' | 'environment';
}

export interface ApiV1ConfigurationDecodedSources {
    readonly sources: readonly ApiV1ConfigurationSource[];
    readonly issues: readonly ApiV1ConfigurationIssue[];
}

interface ReadApiV1ConfigurationSourceInput {
    readonly value: ApiV1ConfigurationSourceValue | undefined;
    readonly source: 'defaults' | 'profile' | 'environment';
    readonly topLevelKeys: ReadonlySet<string>;
    readonly requireTopLevelKeys: boolean;
    readonly issues: ApiV1ConfigurationIssue[];
}

interface CollectApiV1ConfigurationUnknownKeysInput {
    readonly value: ApiV1ConfigurationSourceObject;
    readonly path: string;
    readonly allowedKeys: ReadonlySet<string>;
    readonly source: 'defaults' | 'profile' | 'environment';
    readonly issues: ApiV1ConfigurationIssue[];
}

const DEFAULT_TOP_LEVEL_KEYS = new Set([
    'http',
    'publicApi',
    'database',
    'authentication',
    'clientSessions',
    'stateEventRetention',
    'stateApi',
    'friends',
    'matchmaking',
    'tournaments',
    'parties',
    'group',
    'topology',
    'appInbox',
    'ice',
    'crdt',
    'grantedWsTopics',
    'roomScopedWsTopics',
    'wsCapacityLimits',
    'blackBox',
    'observability',
    'replicaLink'
]);

const OVERLAY_TOP_LEVEL_KEYS = new Set([
    'profile',
    ...DEFAULT_TOP_LEVEL_KEYS
]);

const CONFIGURATION_KEYS_BY_PATH: Readonly<Record<string, ReadonlySet<string>>> = {
    profile: new Set(['productionHardening']),
    http: new Set([
        'hostname',
        'port',
        'replicaCount',
        'corsOrigins',
        'preflightMaxAgeSeconds',
        'shutdownDeadlineMs',
        'webSocketCompression'
    ]),
    publicApi: new Set(['apiBaseUrl', 'wsBaseUrl', 'clockPeerId', 'rtcReplacedLayoutOverlapMs', 'build']),
    'publicApi.build': new Set(['id', 'committedAtEpochMs']),
    database: new Set([
        'mode',
        'dataDirectory',
        'schemaInitialization',
        'pubSub',
        'applicationPool',
        'listenerPool'
    ]),
    'database.applicationPool': new Set([
        'maxConnections',
        'idleTimeoutSeconds',
        'statementTimeoutMs',
        'idleInTransactionTimeoutMs'
    ]),
    'database.listenerPool': new Set(['maxConnections', 'idleTimeoutSeconds']),
    authentication: new Set([
        'registrationMode',
        'staticClientsMode',
        'adminClientIds',
        'sessionTtlMs',
        'webSocketTicketTtlMs',
        'agentSessionTicketTtlMs',
        'maxConcurrentPasswordDerivations',
        'rateLimits'
    ]),
    'authentication.rateLimits': new Set([
        'windowMs',
        'loginIp',
        'loginUsername',
        'registrationIp',
        'registrationUsername',
        'webSocketTicket'
    ]),
    parties: new Set(['maxInvitations', 'invitationLifetimeMs', 'rateLimit']),
    'parties.rateLimit': new Set(['windowMs', 'requests']),
    tournaments: new Set(['profiles', 'rateLimit']),
    'tournaments.rateLimit': new Set(['windowMs', 'requests']),
    matchmaking: new Set(['defaultPolicy', 'policiesByApplication', 'rateLimit']),
    'matchmaking.defaultPolicy': new Set(['players', 'searchTimeoutMs', 'confirmationTimeoutMs', 'maxSearching']),
    'matchmaking.rateLimit': new Set(['windowMs', 'requests']),
    friends: new Set(['maxContacts', 'maxInvitations', 'invitationLifetimeMs', 'rateLimit']),
    'friends.rateLimit': new Set(['windowMs', 'requests']),
    clientSessions: new Set(['disconnectedRetentionMs']),
    stateEventRetention: new Set(['historyMs', 'heartbeatMs']),
    stateApi: new Set(['strictReadAuthorization', 'rateLimits', 'circuitBreaker']),
    'stateApi.rateLimits': new Set(['windowMs', 'request', 'eventList', 'refusedLogin']),
    'stateApi.circuitBreaker': new Set([
        'failureThreshold',
        'openDurationMs',
        'resetDurationMs',
        'samplingDurationMs'
    ]),
    group: new Set([
        'guestBookingByApplication',
        'sessionOfferWindowsByApplication',
        'guestTransferWindowMsByApplication',
        'roomLobbyPoliciesByApplication',
        'eventOrganizerIdsByApplication',
        'eventHandoverWindowMs',
        'eventInvitationScopes',
        'temporaryRoomPoliciesByApplication',
        'guestEventPoliciesByApplication',
        'defaultMaxMembers',
        'currentSnapshotCacheMaxEntries',
        'admission',
        'roomOwnedAppDataBindings'
    ]),
    'group.admission': new Set([
        'windowMs',
        'joinPrincipal',
        'joinGroup',
        'presencePrincipal',
        'presenceGroup'
    ]),
    topology: new Set([
        'planning',
        'recompute',
        'rttRefinement',
        'replay',
        'queueResilience',
        'delivery'
    ]),
    'topology.planning': new Set([
        'topologyKind',
        'degreeLimit',
        'rttReportingDegreeLimit',
        'treeMinSize',
        'meshMinSize',
        'meshParamK',
        'meshExitWidth',
        'treeExitWidth',
        'rttReplanMinimumLayoutAgeMs'
    ]),
    'topology.recompute': new Set(['formationDebounceMs', 'formationMaxWaitMs']),
    'topology.rttRefinement': new Set(['minIntervalMs', 'vivaldiDeltaThresholdMs']),
    'topology.replay': new Set(['mode', 'queueWorkers']),
    'topology.queueResilience': new Set([
        'failureThreshold',
        'openDurationMs',
        'resetDurationMs',
        'samplingDurationMs'
    ]),
    'topology.delivery': new Set([
        'publicationRetentionMs',
        'heartbeatIntervalMs',
        'leaseDurationMs',
        'antiEntropyIntervalMs',
        'pageSize',
        'maxPagesPerTurn',
        'maxEntriesPerTurn',
        'compactionIntervalMs',
        'compactionPageSize',
        'reconnectBatchWindowMs',
        'consumerRetentionMs'
    ]),
    appInbox: new Set([
        'retry',
        'phaseTiming',
        'newLaneConcurrency',
        'newLaneHeldRows',
        'completionWait',
        'finishedRetentionMs'
    ]),
    'appInbox.retry': new Set(['maxAttempts', 'maxDelayMs', 'conflictMaxDelayMs']),
    'appInbox.completionWait': new Set([
        'maxElapsedMs',
        'retryIntervalMs',
        'maxRetryIntervalMs',
        'jitterRatio'
    ]),
    ice: new Set(['mode', 'appName', 'region', 'cacheTtlMs', 'rateLimit']),
    'ice.rateLimit': new Set(['windowMs', 'requests']),
    crdt: new Set(['documentTypePolicies']),
    blackBox: new Set(['operatorToken', 'pgliteEvidence']),
    'blackBox.operatorToken': new Set(['mode', 'allowedClientIds', 'ttlMs']),
    'blackBox.pgliteEvidence': new Set(['mode', 'directory', 'pollIntervalMs']),
    observability: new Set(['timingLogs', 'heapSampleIntervalMs', 'startupSummary']),
    replicaLink: new Set([
        'listenHostname',
        'listenPort',
        'advertisedAddress',
        'certificatePath',
        'privateKeyPath',
        'certificateAuthorityPath'
    ])
};

const ENVIRONMENT_NAME_BY_PATH: Readonly<Record<string, string>> = {
    'http.hostname': 'RALLAR_HTTP_HOSTNAME',
    'http.port': 'PORT',
    'http.replicaCount': 'RALLAR_API_REPLICA_COUNT',
    'http.shutdownDeadlineMs': 'RALLAR_SHUTDOWN_DEADLINE_MS',
    'http.webSocketCompression': 'RALLAR_WS_COMPRESSION',
    'http.corsOrigins': 'CORS_ORIGINS',
    'publicApi.apiBaseUrl': 'RALLAR_API_BASE_URL',
    'publicApi.clockPeerId': 'RALLAR_SERVER_CLOCK_PEER_ID',
    'publicApi.wsBaseUrl': 'RALLAR_WS_BASE_URL',
    'publicApi.build.id': 'RALLAR_BUILD_ID',
    'publicApi.build.committedAtEpochMs': 'RALLAR_BUILD_COMMITTED_AT_EPOCH_MS',
    'database.mode': 'RALLAR_SQL_BACKEND',
    'database.dataDirectory': 'RALLAR_PGLITE_DATA_DIR',
    'database.schemaInitialization': 'RALLAR_PGLITE_SCHEMA_INIT',
    'database.pubSub': 'RALLAR_DB_PUBSUB',
    'authentication.registrationMode': 'AUTH_REGISTRATION_MODE',
    'authentication.staticClientsMode': 'AUTH_STATIC_CLIENTS_MODE',
    'authentication.adminClientIds': 'AUTH_ADMIN_CLIENT_IDS',
    'authentication.rateLimits.loginIp': 'RALLAR_LOGIN_IP_RATE_LIMIT',
    'authentication.rateLimits.loginUsername': 'RALLAR_LOGIN_USER_RATE_LIMIT',
    'authentication.rateLimits.registrationIp': 'RALLAR_REGISTRATION_IP_RATE_LIMIT',
    'authentication.rateLimits.registrationUsername': 'RALLAR_REGISTRATION_USER_RATE_LIMIT',
    'clientSessions.disconnectedRetentionMs': 'RALLAR_CLIENT_SESSION_DISCONNECTED_RETENTION_MS',
    'stateEventRetention.historyMs': 'RALLAR_STATE_EVENT_HISTORY_RETENTION_MS',
    'stateEventRetention.heartbeatMs': 'RALLAR_STATE_EVENT_HEARTBEAT_RETENTION_MS',
    'stateApi.strictReadAuthorization': 'RALLAR_STATE_STRICT_READ_AUTH',
    'matchmaking.policiesByApplication': 'RALLAR_MATCHMAKING_POLICIES_BY_APPLICATION_JSON',
    'group.guestEventPoliciesByApplication': 'RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON',
    'group.eventInvitationScopes': 'RALLAR_EVENT_INVITATION_SCOPES_JSON',
    'group.temporaryRoomPoliciesByApplication': 'RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON',
    'group.roomOwnedAppDataBindings': 'RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON',
    'group.eventHandoverWindowMs': 'RALLAR_EVENT_HANDOVER_WINDOW_MS',
    'group.defaultMaxMembers': 'RALLAR_GROUP_DEFAULT_MAX_MEMBERS',
    'group.currentSnapshotCacheMaxEntries': 'RALLAR_GROUP_CURRENT_SNAPSHOT_CACHE_MAX_ENTRIES',
    'group.admission.joinPrincipal': 'RALLAR_GROUP_JOIN_ADMISSION_PRINCIPAL_RATE_LIMIT',
    'group.admission.joinGroup': 'RALLAR_GROUP_JOIN_ADMISSION_GROUP_RATE_LIMIT',
    'group.admission.presencePrincipal': 'RALLAR_GROUP_PRESENCE_CONNECT_PRINCIPAL_RATE_LIMIT',
    'group.admission.presenceGroup': 'RALLAR_GROUP_PRESENCE_CONNECT_GROUP_RATE_LIMIT',
    'topology.planning.degreeLimit': 'RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT',
    'topology.planning.rttReportingDegreeLimit': 'RALLAR_RTC_RTT_REPORTING_DEGREE_LIMIT',
    'topology.planning.treeMinSize': 'RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE',
    'topology.planning.meshMinSize': 'RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE',
    'topology.planning.meshParamK': 'RALLAR_RTC_TOPOLOGY_MESH_PARAM_K',
    'topology.planning.meshExitWidth': 'RALLAR_RTC_TOPOLOGY_MESH_EXIT_WIDTH',
    'topology.planning.treeExitWidth': 'RALLAR_RTC_TOPOLOGY_TREE_EXIT_WIDTH',
    'topology.planning.rttReplanMinimumLayoutAgeMs': 'RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS',
    'topology.recompute.formationDebounceMs': 'RALLAR_RTC_TOPOLOGY_RECOMPUTE_DEBOUNCE_MS',
    'topology.recompute.formationMaxWaitMs': 'RALLAR_RTC_TOPOLOGY_RECOMPUTE_MAX_WAIT_MS',
    'topology.rttRefinement.minIntervalMs': 'RALLAR_RTC_TOPOLOGY_RTT_REFINEMENT_MIN_INTERVAL_MS',
    'topology.rttRefinement.vivaldiDeltaThresholdMs': 'RALLAR_RTC_TOPOLOGY_RTT_VIVALDI_DELTA_MS',
    'topology.replay.mode': 'RALLAR_RTC_TOPOLOGY_REPLAY',
    'topology.replay.queueWorkers': 'RALLAR_API_QUEUE_WORKERS',
    'appInbox.retry.maxAttempts': 'RALLAR_APP_INBOX_MAX_ATTEMPTS',
    'appInbox.retry.maxDelayMs': 'RALLAR_APP_INBOX_MAX_RETRY_DELAY_MS',
    'appInbox.retry.conflictMaxDelayMs': 'RALLAR_APP_INBOX_CONFLICT_MAX_RETRY_DELAY_MS',
    'appInbox.phaseTiming': 'RALLAR_APP_INBOX_PHASE_TIMING',
    'appInbox.newLaneConcurrency': 'RALLAR_APP_INBOX_NEW_LANE_CONCURRENCY',
    'appInbox.newLaneHeldRows': 'RALLAR_APP_INBOX_NEW_LANE_HELD_ROWS',
    'appInbox.completionWait.maxElapsedMs': 'RALLAR_APP_INBOX_WAIT_MAX_ELAPSED_MS',
    'appInbox.completionWait.retryIntervalMs': 'RALLAR_APP_INBOX_WAIT_RETRY_INTERVAL_MS',
    'appInbox.completionWait.maxRetryIntervalMs': 'RALLAR_APP_INBOX_WAIT_MAX_RETRY_INTERVAL_MS',
    'appInbox.completionWait.jitterRatio': 'RALLAR_APP_INBOX_WAIT_JITTER_RATIO',
    'appInbox.finishedRetentionMs': 'RALLAR_APP_INBOX_FINISHED_RETENTION_MS',
    'ice.mode': 'RALLAR_ICE_MODE',
    'ice.rateLimit.requests': 'RALLAR_ICE_RATE_LIMIT_REQUESTS',
    'ice.appName': 'METERED_APP_NAME',
    'ice.region': 'METERED_REGION',
    'crdt.documentTypePolicies': 'RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON',
    grantedWsTopics: 'RALLAR_GRANTED_WS_TOPICS_JSON',
    roomScopedWsTopics: 'RALLAR_ROOM_SCOPED_WS_TOPICS_JSON',
    wsCapacityLimits: 'RALLAR_WS_CAPACITY_LIMITS_JSON',
    'blackBox.operatorToken.allowedClientIds': 'RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS',
    'blackBox.operatorToken.ttlMs': 'RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS',
    'blackBox.pgliteEvidence.directory': 'RALLAR_BLACK_BOX_PGLITE_SNAPSHOT_DIR',
    'observability.timingLogs': 'RALLAR_TIMING_LOGS',
    'replicaLink.listenHostname': 'RALLAR_REPLICA_LINK_LISTEN_HOSTNAME',
    'replicaLink.listenPort': 'RALLAR_REPLICA_LINK_LISTEN_PORT',
    'replicaLink.advertisedAddress': 'RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS',
    'replicaLink.certificatePath': 'RALLAR_REPLICA_LINK_CERTIFICATE_PATH',
    'replicaLink.privateKeyPath': 'RALLAR_REPLICA_LINK_PRIVATE_KEY_PATH',
    'replicaLink.certificateAuthorityPath': 'RALLAR_REPLICA_LINK_CA_PATH'
};

export function readApiV1ConfigurationDecodedSources(
    input: DecodeApiV1ConfigurationInput
): ApiV1ConfigurationDecodedSources {
    const issues: ApiV1ConfigurationIssue[] = [];
    return {
        sources: [
            readApiV1ConfigurationSource({
                value: input.defaultsSource,
                source: 'defaults',
                topLevelKeys: DEFAULT_TOP_LEVEL_KEYS,
                requireTopLevelKeys: true,
                issues
            }),
            readApiV1ConfigurationSource({
                value: input.profileSource,
                source: 'profile',
                topLevelKeys: OVERLAY_TOP_LEVEL_KEYS,
                requireTopLevelKeys: false,
                issues
            }),
            readApiV1ConfigurationSource({
                value: input.environmentSource,
                source: 'environment',
                topLevelKeys: OVERLAY_TOP_LEVEL_KEYS,
                requireTopLevelKeys: false,
                issues
            })
        ],
        issues
    };
}

export function readApiV1ConfigurationSourcePath(
    source: ApiV1ConfigurationSourceObject,
    path: string
): ApiV1ConfigurationSourcePathValue {
    const segments = path.split('.');
    let current: ApiV1ConfigurationSourceValue | undefined = source;
    for (const [index, segment] of segments.entries()) {
        if (!isApiV1ConfigurationSourceRecord(current)) {
            return { found: true, blocked: true, value: undefined };
        }
        if (!Object.hasOwn(current, segment)) {
            return { found: false, blocked: false, value: undefined };
        }
        current = current[segment];
        if (
            index < segments.length - 1 &&
            !isApiV1ConfigurationSourceRecord(current)
        ) {
            return { found: true, blocked: true, value: undefined };
        }
    }
    return { found: true, blocked: false, value: current };
}

export function apiV1ConfigurationEnvironmentName(path: string): string | undefined {
    return ENVIRONMENT_NAME_BY_PATH[path];
}

function readApiV1ConfigurationSource(
    input: ReadApiV1ConfigurationSourceInput
): ApiV1ConfigurationSource {
    if (!isApiV1ConfigurationSourceRecord(input.value)) {
        input.issues.push({
            source: input.source,
            path: '',
            code: 'invalid-object',
            message: 'Configuration source must be an object.'
        });
        return { name: input.source, value: {} };
    }
    collectApiV1ConfigurationUnknownKeys({
        value: input.value,
        path: '',
        allowedKeys: input.topLevelKeys,
        source: input.source,
        issues: input.issues
    });
    if (input.requireTopLevelKeys) {
        for (const key of input.topLevelKeys) {
            if (!Object.hasOwn(input.value, key)) {
                input.issues.push({
                    source: input.source,
                    path: key,
                    code: 'missing-property',
                    message: 'Required configuration property is missing.'
                });
            }
        }
    }
    return { name: input.source, value: input.value };
}

function collectApiV1ConfigurationUnknownKeys(
    input: CollectApiV1ConfigurationUnknownKeysInput
): void {
    for (const key of Object.keys(input.value)) {
        const childPath = input.path.length === 0 ? key : `${input.path}.${key}`;
        if (!input.allowedKeys.has(key)) {
            input.issues.push({
                source: input.source,
                path: childPath,
                environmentName: environmentNameForSource(input.source, childPath),
                code: 'unknown-property',
                message: 'Configuration source contains an unknown property.'
            });
            continue;
        }
        const childKeys = CONFIGURATION_KEYS_BY_PATH[childPath];
        if (
            childKeys === undefined ||
            childPath === 'crdt.documentTypePolicies'
        ) {
            continue;
        }
        const child = input.value[key];
        if (!isApiV1ConfigurationSourceRecord(child)) {
            input.issues.push({
                source: input.source,
                path: childPath,
                environmentName: environmentNameForSource(input.source, childPath),
                code: 'invalid-object',
                message: 'Configuration section must be an object.'
            });
            continue;
        }
        collectApiV1ConfigurationUnknownKeys({
            value: child,
            path: childPath,
            allowedKeys: childKeys,
            source: input.source,
            issues: input.issues
        });
    }
}

function environmentNameForSource(
    source: ApiV1ConfigurationIssueSource,
    path: string
): string | undefined {
    return source === 'environment' ? ENVIRONMENT_NAME_BY_PATH[path] : undefined;
}

export function isApiV1ConfigurationSourceRecord(
    value: ApiV1ConfigurationSourceValue | undefined
): value is ApiV1ConfigurationSourceObject {
    return typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        Object.getPrototypeOf(value) === Object.prototype;
}
