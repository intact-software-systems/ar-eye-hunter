import { ApiV1ConfigurationError } from './api-v1-configuration-error.ts';
import type { ApiV1ConfigurationProfile } from './api-v1-configuration.ts';
import type {
    ApiV1ConfigurationSourceObject,
    ApiV1ConfigurationSourceValue
} from './decode-api-v1-configuration-source.ts';

export type ApiV1ConfigurationEnvironment = Readonly<Record<string, string | undefined>>;

export interface ApiV1ConfigurationEnvironmentResolution {
    readonly profileName: ApiV1ConfigurationProfile['name'];
    readonly environmentSource: ApiV1ConfigurationSourceObject;
    readonly appliedEnvironmentOverrideNames: readonly string[];
    readonly secretsSource: ApiV1ConfigurationSourceObject;
}

interface MutableSourceObject {
    [key: string]: ApiV1ConfigurationSourceValue | undefined;
}

interface ApiV1ConfigurationEnvironmentOverlay extends MutableSourceObject {
    profile: MutableSourceObject;
    http: MutableSourceObject;
    publicApi: MutableSourceObject & { build: MutableSourceObject; };
    database: MutableSourceObject;
    authentication: MutableSourceObject & { rateLimits: MutableSourceObject; };
    clientSessions: MutableSourceObject;
    stateEventRetention: MutableSourceObject;
    stateApi: MutableSourceObject;
    parties: MutableSourceObject;
    group: MutableSourceObject & { admission: MutableSourceObject; };
    matchmaking: MutableSourceObject;
    topology: MutableSourceObject & {
        planning: MutableSourceObject;
        recompute: MutableSourceObject;
        rttRefinement: MutableSourceObject;
        replay: MutableSourceObject;
    };
    appInbox: MutableSourceObject & { retry: MutableSourceObject; completionWait: MutableSourceObject; };
    ice: MutableSourceObject & { rateLimit: MutableSourceObject; };
    crdt: MutableSourceObject;
    tournaments: MutableSourceObject;
    blackBox: MutableSourceObject & {
        operatorToken: MutableSourceObject;
        pgliteEvidence: MutableSourceObject;
    };
    observability: MutableSourceObject;
    replicaLink: MutableSourceObject;
}

interface EnvironmentSetting {
    readonly name: string;
    readonly decode: (raw: string) => ApiV1ConfigurationSourceValue;
    readonly apply: (
        source: ApiV1ConfigurationEnvironmentOverlay,
        value: ApiV1ConfigurationSourceValue
    ) => void;
}

const SECRET_SETTING_KEYS = [
    ['DATABASE_URL', 'databaseUrl'],
    ['RALLAR_NEARBY_JSON', 'nearby'],
    ['RALLAR_AUTH_CREDENTIAL_SECRET', 'authenticationCredentialSecret'],
    ['AUTH_REGISTRATION_INVITATION_CODE', 'registrationInvitationCode'],
    ['RALLAR_WEB_PUSH_VAPID_JSON', 'webPushVapid'],
    ['METERED_API_KEY', 'meteredApiKey'],
    ['CLOUDFLARE_TURN_API_TOKEN', 'cloudflareTurnApiToken'],
    ['RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET', 'blackBoxOperatorTokenSecret']
] as const;

export function readApiV1ConfigurationEnvironment(
    environment: ApiV1ConfigurationEnvironment
): ApiV1ConfigurationEnvironmentResolution {
    const profileName = readProfileName(environment);
    const environmentSource = createEnvironmentOverlay();
    const appliedEnvironmentOverrideNames: string[] = [];
    for (const setting of ENVIRONMENT_SETTINGS) {
        const raw = environment[setting.name];
        if (raw === undefined) {
            continue;
        }
        setting.apply(environmentSource, setting.decode(raw));
        appliedEnvironmentOverrideNames.push(setting.name);
    }
    const secretsSource: MutableSourceObject = {};
    for (const [name, key] of SECRET_SETTING_KEYS) {
        const value = environment[name];
        if (value !== undefined) {
            secretsSource[key] = value;
        }
    }
    return {
        profileName,
        environmentSource,
        appliedEnvironmentOverrideNames,
        secretsSource
    };
}

function readProfileName(
    environment: ApiV1ConfigurationEnvironment
): ApiV1ConfigurationProfile['name'] {
    const value = environment['RALLAR_API_CONFIGURATION_PROFILE'];
    if (value === undefined) {
        return 'dev';
    }
    if (
        value === 'dev' ||
        value === 'prod' ||
        value === 'prod-hardened' ||
        value === 'prod-in-memory'
    ) {
        return value;
    }
    throw new ApiV1ConfigurationError([{
        source: 'environment',
        path: 'profile.name',
        environmentName: 'RALLAR_API_CONFIGURATION_PROFILE',
        code: 'invalid-profile-selector',
        message: 'Profile selector must be exactly dev, prod, prod-hardened, or prod-in-memory.'
    }]);
}

function createEnvironmentOverlay(): ApiV1ConfigurationEnvironmentOverlay {
    return {
        profile: {},
        http: {},
        publicApi: { build: {} },
        database: {},
        authentication: { rateLimits: {} },
        clientSessions: {},
        stateEventRetention: {},
        stateApi: {},
        parties: {},
        group: { admission: {} },
        matchmaking: {},
        topology: {
            planning: {},
            recompute: {},
            rttRefinement: {},
            replay: {}
        },
        appInbox: { retry: {}, completionWait: {} },
        ice: { rateLimit: {} },
        crdt: {},
        tournaments: {},
        blackBox: { operatorToken: {}, pgliteEvidence: {} },
        observability: {},
        replicaLink: {}
    };
}

function decodeString(raw: string): string {
    return raw.trim();
}

function decodeBoolean(raw: string): ApiV1ConfigurationSourceValue {
    const value = raw.trim();
    if (value === '1' || value === 'true') {
        return true;
    }
    if (value === '0' || value === 'false') {
        return false;
    }
    return value;
}

function decodeNumber(raw: string): ApiV1ConfigurationSourceValue {
    const value = raw.trim();
    return value.length === 0 ? value : Number(value);
}

function decodeCsv(raw: string): readonly string[] {
    return raw.split(',').map((value) => value.trim());
}

function decodeJson(raw: string): ApiV1ConfigurationSourceValue {
    try {
        return JSON.parse(raw) as ApiV1ConfigurationSourceValue;
    }
    catch {
        return raw;
    }
}

const ENVIRONMENT_SETTINGS: readonly EnvironmentSetting[] = [
    {
        name: 'RALLAR_MATCHMAKING_POLICIES_BY_APPLICATION_JSON',
        decode: decodeJson,
        apply: (source, value) => source.matchmaking.policiesByApplication = value
    },
    {
        name: 'RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON',
        decode: decodeJson,
        apply: (source, value) => source.group.guestEventPoliciesByApplication = value
    },
    {
        name: 'RALLAR_EVENT_INVITATION_SCOPES_JSON',
        decode: decodeJson,
        apply: (source, value) => source.group.eventInvitationScopes = value
    },
    {
        name: 'RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON',
        decode: decodeJson,
        apply: (source, value) => source.group.temporaryRoomPoliciesByApplication = value
    },
    {
        name: 'RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON',
        decode: decodeJson,
        apply: (source, value) => source.group.roomOwnedAppDataBindings = value
    },
    {
        name: 'RALLAR_HTTP_HOSTNAME',
        decode: decodeString,
        apply: (source, value) => source.http.hostname = value
    },
    {
        name: 'PORT',
        decode: decodeNumber,
        apply: (source, value) => source.http.port = value
    },
    {
        name: 'RALLAR_API_REPLICA_COUNT',
        decode: decodeNumber,
        apply: (source, value) => source.http.replicaCount = value
    },
    {
        name: 'RALLAR_SHUTDOWN_DEADLINE_MS',
        decode: decodeNumber,
        apply: (source, value) => source.http.shutdownDeadlineMs = value
    },
    {
        name: 'RALLAR_WS_COMPRESSION',
        decode: decodeString,
        apply: (source, value) => source.http.webSocketCompression = value
    },
    {
        name: 'CORS_ORIGINS',
        decode: decodeCsv,
        apply: (source, value) => source.http.corsOrigins = value
    },
    {
        name: 'RALLAR_API_BASE_URL',
        decode: decodeString,
        apply: (source, value) => source.publicApi.apiBaseUrl = value
    },
    {
        name: 'RALLAR_SERVER_CLOCK_PEER_ID',
        decode: decodeString,
        apply: (source, value) => source.publicApi.clockPeerId = value
    },
    {
        name: 'RALLAR_WS_BASE_URL',
        decode: decodeString,
        apply: (source, value) => source.publicApi.wsBaseUrl = value
    },
    {
        name: 'RALLAR_BUILD_ID',
        decode: decodeString,
        apply: (source, value) => source.publicApi.build.id = value
    },
    {
        name: 'RALLAR_BUILD_COMMITTED_AT_EPOCH_MS',
        decode: decodeNumber,
        apply: (source, value) => source.publicApi.build.committedAtEpochMs = value
    },
    {
        name: 'RALLAR_SQL_BACKEND',
        decode: decodeString,
        apply: (source, value) => source.database.mode = value
    },
    {
        name: 'RALLAR_PGLITE_DATA_DIR',
        decode: decodeString,
        apply: (source, value) => source.database.dataDirectory = value
    },
    {
        name: 'RALLAR_PGLITE_SCHEMA_INIT',
        decode: decodeString,
        apply: (source, value) => source.database.schemaInitialization = value
    },
    {
        name: 'RALLAR_DB_PUBSUB',
        decode: decodeString,
        apply: (source, value) => source.database.pubSub = value
    },
    {
        name: 'AUTH_REGISTRATION_MODE',
        decode: decodeString,
        apply: (source, value) => source.authentication.registrationMode = value
    },
    {
        name: 'AUTH_ADMIN_CLIENT_IDS',
        decode: decodeCsv,
        apply: (source, value) => source.authentication.adminClientIds = value
    },
    {
        name: 'AUTH_STATIC_CLIENTS_MODE',
        decode: decodeString,
        apply: (source, value) => source.authentication.staticClientsMode = value
    },
    {
        name: 'RALLAR_AUTH_MAX_CONCURRENT_PASSWORD_DERIVATIONS',
        decode: decodeNumber,
        apply: (source, value) => source.authentication.maxConcurrentPasswordDerivations = value
    },
    {
        name: 'RALLAR_LOGIN_IP_RATE_LIMIT',
        decode: decodeNumber,
        apply: (source, value) => source.authentication.rateLimits.loginIp = value
    },
    {
        name: 'RALLAR_LOGIN_USER_RATE_LIMIT',
        decode: decodeNumber,
        apply: (source, value) => source.authentication.rateLimits.loginUsername = value
    },
    {
        name: 'RALLAR_REGISTRATION_IP_RATE_LIMIT',
        decode: decodeNumber,
        apply: (source, value) => source.authentication.rateLimits.registrationIp = value
    },
    {
        name: 'RALLAR_REGISTRATION_USER_RATE_LIMIT',
        decode: decodeNumber,
        apply: (source, value) => source.authentication.rateLimits.registrationUsername = value
    },
    {
        name: 'RALLAR_CLIENT_SESSION_DISCONNECTED_RETENTION_MS',
        decode: decodeNumber,
        apply: (source, value) => source.clientSessions.disconnectedRetentionMs = value
    },
    {
        name: 'RALLAR_STATE_EVENT_HISTORY_RETENTION_MS',
        decode: decodeNumber,
        apply: (source, value) => source.stateEventRetention.historyMs = value
    },
    {
        name: 'RALLAR_STATE_EVENT_HEARTBEAT_RETENTION_MS',
        decode: decodeNumber,
        apply: (source, value) => source.stateEventRetention.heartbeatMs = value
    },
    {
        name: 'RALLAR_STATE_STRICT_READ_AUTH',
        decode: decodeBoolean,
        apply: (source, value) => source.stateApi.strictReadAuthorization = value
    },
    {
        name: 'RALLAR_EVENT_HANDOVER_WINDOW_MS',
        decode: decodeNumber,
        apply: (source, value) => source.group.eventHandoverWindowMs = value
    },
    {
        name: 'RALLAR_GROUP_DEFAULT_MAX_MEMBERS',
        decode: decodeNumber,
        apply: (source, value) => source.group.defaultMaxMembers = value
    },
    {
        name: 'RALLAR_GROUP_CURRENT_SNAPSHOT_CACHE_MAX_ENTRIES',
        decode: decodeNumber,
        apply: (source, value) => source.group.currentSnapshotCacheMaxEntries = value
    },
    {
        name: 'RALLAR_GROUP_JOIN_ADMISSION_PRINCIPAL_RATE_LIMIT',
        decode: decodeNumber,
        apply: (source, value) => source.group.admission.joinPrincipal = value
    },
    {
        name: 'RALLAR_GROUP_JOIN_ADMISSION_GROUP_RATE_LIMIT',
        decode: decodeNumber,
        apply: (source, value) => source.group.admission.joinGroup = value
    },
    {
        name: 'RALLAR_GROUP_PRESENCE_CONNECT_PRINCIPAL_RATE_LIMIT',
        decode: decodeNumber,
        apply: (source, value) => source.group.admission.presencePrincipal = value
    },
    {
        name: 'RALLAR_GROUP_PRESENCE_CONNECT_GROUP_RATE_LIMIT',
        decode: decodeNumber,
        apply: (source, value) => source.group.admission.presenceGroup = value
    },
    {
        name: 'RALLAR_RTC_TOPOLOGY_DEGREE_LIMIT',
        decode: decodeNumber,
        apply: (source, value) => source.topology.planning.degreeLimit = value
    },
    {
        name: 'RALLAR_RTC_RTT_REPORTING_DEGREE_LIMIT',
        decode: decodeNumber,
        apply: (source, value) => source.topology.planning.rttReportingDegreeLimit = value
    },
    {
        name: 'RALLAR_RTC_TOPOLOGY_TREE_MIN_SIZE',
        decode: decodeNumber,
        apply: (source, value) => source.topology.planning.treeMinSize = value
    },
    {
        name: 'RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE',
        decode: decodeNumber,
        apply: (source, value) => source.topology.planning.meshMinSize = value
    },
    {
        name: 'RALLAR_RTC_TOPOLOGY_MESH_PARAM_K',
        decode: decodeNumber,
        apply: (source, value) => source.topology.planning.meshParamK = value
    },
    {
        name: 'RALLAR_RTC_TOPOLOGY_MESH_EXIT_WIDTH',
        decode: decodeNumber,
        apply: (source, value) => source.topology.planning.meshExitWidth = value
    },
    {
        name: 'RALLAR_RTC_TOPOLOGY_TREE_EXIT_WIDTH',
        decode: decodeNumber,
        apply: (source, value) => source.topology.planning.treeExitWidth = value
    },
    {
        name: 'RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS',
        decode: decodeNumber,
        apply: (source, value) => source.topology.planning.rttReplanMinimumLayoutAgeMs = value
    },
    {
        name: 'RALLAR_RTC_TOPOLOGY_RECOMPUTE_DEBOUNCE_MS',
        decode: decodeNumber,
        apply: (source, value) => source.topology.recompute.formationDebounceMs = value
    },
    {
        name: 'RALLAR_RTC_TOPOLOGY_RECOMPUTE_MAX_WAIT_MS',
        decode: decodeNumber,
        apply: (source, value) => source.topology.recompute.formationMaxWaitMs = value
    },
    {
        name: 'RALLAR_RTC_TOPOLOGY_RTT_REFINEMENT_MIN_INTERVAL_MS',
        decode: decodeNumber,
        apply: (source, value) => source.topology.rttRefinement.minIntervalMs = value
    },
    {
        name: 'RALLAR_RTC_TOPOLOGY_RTT_VIVALDI_DELTA_MS',
        decode: decodeNumber,
        apply: (source, value) => source.topology.rttRefinement.vivaldiDeltaThresholdMs = value
    },
    {
        name: 'RALLAR_RTC_TOPOLOGY_REPLAY',
        decode: decodeString,
        apply: (source, value) => source.topology.replay.mode = value
    },
    {
        name: 'RALLAR_API_QUEUE_WORKERS',
        decode: decodeString,
        apply: (source, value) => source.topology.replay.queueWorkers = value
    },
    {
        name: 'RALLAR_APP_INBOX_MAX_ATTEMPTS',
        decode: decodeNumber,
        apply: (source, value) => source.appInbox.retry.maxAttempts = value
    },
    {
        name: 'RALLAR_APP_INBOX_MAX_RETRY_DELAY_MS',
        decode: decodeNumber,
        apply: (source, value) => source.appInbox.retry.maxDelayMs = value
    },
    {
        name: 'RALLAR_APP_INBOX_CONFLICT_MAX_RETRY_DELAY_MS',
        decode: decodeNumber,
        apply: (source, value) => source.appInbox.retry.conflictMaxDelayMs = value
    },
    {
        name: 'RALLAR_APP_INBOX_PHASE_TIMING',
        decode: decodeBoolean,
        apply: (source, value) => source.appInbox.phaseTiming = value
    },
    {
        name: 'RALLAR_APP_INBOX_NEW_LANE_CONCURRENCY',
        decode: decodeNumber,
        apply: (source, value) => source.appInbox.newLaneConcurrency = value
    },
    {
        name: 'RALLAR_APP_INBOX_NEW_LANE_HELD_ROWS',
        decode: decodeNumber,
        apply: (source, value) => source.appInbox.newLaneHeldRows = value
    },
    {
        name: 'RALLAR_APP_INBOX_WAIT_MAX_ELAPSED_MS',
        decode: decodeNumber,
        apply: (source, value) => source.appInbox.completionWait.maxElapsedMs = value
    },
    {
        name: 'RALLAR_APP_INBOX_WAIT_RETRY_INTERVAL_MS',
        decode: decodeNumber,
        apply: (source, value) => source.appInbox.completionWait.retryIntervalMs = value
    },
    {
        name: 'RALLAR_APP_INBOX_WAIT_MAX_RETRY_INTERVAL_MS',
        decode: decodeNumber,
        apply: (source, value) => source.appInbox.completionWait.maxRetryIntervalMs = value
    },
    {
        name: 'RALLAR_APP_INBOX_WAIT_JITTER_RATIO',
        decode: decodeNumber,
        apply: (source, value) => source.appInbox.completionWait.jitterRatio = value
    },
    {
        name: 'RALLAR_APP_INBOX_FINISHED_RETENTION_MS',
        decode: decodeNumber,
        apply: (source, value) => source.appInbox.finishedRetentionMs = value
    },
    {
        name: 'RALLAR_ICE_MODE',
        decode: decodeString,
        apply: (source, value) => source.ice.mode = value
    },
    {
        name: 'RALLAR_ICE_RATE_LIMIT_REQUESTS',
        decode: decodeNumber,
        apply: (source, value) => source.ice.rateLimit.requests = value
    },
    {
        name: 'CLOUDFLARE_TURN_KEY_ID',
        decode: decodeString,
        apply: (source, value) => source.ice.keyId = value
    },
    {
        name: 'METERED_APP_NAME',
        decode: decodeString,
        apply: (source, value) => source.ice.appName = value
    },
    {
        name: 'METERED_REGION',
        decode: decodeString,
        apply: (source, value) => source.ice.region = value
    },
    {
        name: 'RALLAR_CRDT_DOCUMENT_TYPE_POLICIES_JSON',
        decode: decodeJson,
        apply: (source, value) => source.crdt.documentTypePolicies = value
    },
    {
        name: 'RALLAR_TOURNAMENT_PROFILES_JSON',
        decode: decodeJson,
        apply: (source, value) => source.tournaments.profiles = value
    },
    {
        name: 'RALLAR_GRANTED_WS_TOPICS_JSON',
        decode: decodeJson,
        apply: (source, value) => source.grantedWsTopics = value
    },
    {
        name: 'RALLAR_ROOM_SCOPED_WS_TOPICS_JSON',
        decode: decodeJson,
        apply: (source, value) => source.roomScopedWsTopics = value
    },
    {
        name: 'RALLAR_WS_CAPACITY_LIMITS_JSON',
        decode: decodeJson,
        apply: (source, value) => source.wsCapacityLimits = value
    },
    {
        name: 'RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS',
        decode: decodeCsv,
        apply: (source, value) => source.blackBox.operatorToken.allowedClientIds = value
    },
    {
        name: 'RALLAR_BLACK_BOX_OPERATOR_TOKEN_TTL_MS',
        decode: decodeNumber,
        apply: (source, value) => source.blackBox.operatorToken.ttlMs = value
    },
    {
        name: 'RALLAR_BLACK_BOX_PGLITE_SNAPSHOT_DIR',
        decode: decodeString,
        apply: (source, value) => {
            source.blackBox.pgliteEvidence.mode = 'directory';
            source.blackBox.pgliteEvidence.directory = value;
        }
    },
    {
        name: 'RALLAR_TIMING_LOGS',
        decode: decodeBoolean,
        apply: (source, value) => source.observability.timingLogs = value
    },
    {
        name: 'RALLAR_REPLICA_LINK_LISTEN_HOSTNAME',
        decode: decodeString,
        apply: (source, value) => source.replicaLink.listenHostname = value
    },
    {
        name: 'RALLAR_REPLICA_LINK_LISTEN_PORT',
        decode: decodeNumber,
        apply: (source, value) => source.replicaLink.listenPort = value
    },
    {
        name: 'RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS',
        decode: decodeString,
        apply: (source, value) => source.replicaLink.advertisedAddress = value
    },
    {
        name: 'RALLAR_REPLICA_LINK_CERTIFICATE_PATH',
        decode: decodeString,
        apply: (source, value) => source.replicaLink.certificatePath = value
    },
    {
        name: 'RALLAR_REPLICA_LINK_PRIVATE_KEY_PATH',
        decode: decodeString,
        apply: (source, value) => source.replicaLink.privateKeyPath = value
    },
    {
        name: 'RALLAR_REPLICA_LINK_CA_PATH',
        decode: decodeString,
        apply: (source, value) => source.replicaLink.certificateAuthorityPath = value
    }
];
