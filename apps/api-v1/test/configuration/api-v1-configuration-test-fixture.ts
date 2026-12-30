import type {
    ApiV1ConfigurationSourceValue,
    DecodeApiV1ConfigurationInput
} from '../../src/configuration/decode-api-v1-configuration-source.ts';

export interface MutableApiV1ConfigurationSourceObject {
    [key: string]: ApiV1ConfigurationSourceValue | undefined;
}

export interface MutableDecodeApiV1ConfigurationInput extends DecodeApiV1ConfigurationInput {
    profileName: ApiV1ConfigurationSourceValue | undefined;
    defaultsSource: ApiV1ConfigurationSourceValue | undefined;
    profileSource: ApiV1ConfigurationSourceValue | undefined;
    environmentSource: ApiV1ConfigurationSourceValue | undefined;
    appliedEnvironmentOverrideNames: ApiV1ConfigurationSourceValue | undefined;
    secretsSource: ApiV1ConfigurationSourceValue | undefined;
    staticClientsSource: ApiV1ConfigurationSourceValue | undefined;
}

export const CONFIGURATION_SECRET_SENTINELS = {
    authenticationCredentialSecret: 'auth-secret-sentinel-8de3f40c-at-least-32',
    blackBoxOperatorTokenSecret: 'operator-secret-sentinel-325c7e21',
    databaseUrl: 'postgres://configuration-user:database-secret-sentinel@database.test/rallar',
    meteredApiKey: 'metered-secret-sentinel-2c51c947'
} as const;

const CONFIGURATION_DEFAULTS_SOURCE = {
    http: {
        port: 8080,
        corsOrigins: [
            'http://localhost:5173',
            'http://localhost:5174',
            'http://localhost:5175',
            'http://localhost:5176'
        ],
        preflightMaxAgeSeconds: 600,
        webSocketCompression: 'dedicated'
    },
    publicApi: {
        apiBaseUrl: 'http://localhost:8080',
        wsBaseUrl: 'ws://localhost:8080',
        rtcReplacedLayoutOverlapMs: 15_000
    },
    database: {
        mode: 'pglite-memory',
        dataDirectory: 'memory://',
        schemaInitialization: 'auto',
        pubSub: 'local',
        applicationPool: {
            maxConnections: 5,
            idleTimeoutSeconds: 20,
            statementTimeoutMs: 20_000,
            idleInTransactionTimeoutMs: 10_000
        },
        listenerPool: {
            maxConnections: 1,
            idleTimeoutSeconds: 0
        }
    },
    authentication: {
        registrationMode: 'public',
        staticClientsMode: 'demo',
        adminClientIds: ['admin'],
        sessionTtlMs: 2_592_000_000,
        webSocketTicketTtlMs: 30_000,
        agentSessionTicketTtlMs: 60_000,
        maxConcurrentPasswordDerivations: 3,
        rateLimits: {
            windowMs: 60_000,
            loginIp: 30,
            loginUsername: 5,
            registrationIp: 20,
            registrationUsername: 5,
            webSocketTicket: 30
        }
    },
    parties: { maxInvitations: 16, invitationLifetimeMs: 600000, rateLimit: { windowMs: 60000, requests: 60 } },
    tournaments: { profiles: [], rateLimit: { windowMs: 60000, requests: 60 } },
    matchmaking: {
        defaultPolicy: { players: 2, searchTimeoutMs: 120000, confirmationTimeoutMs: 30000, maxSearching: 256 },
        policiesByApplication: {},
        rateLimit: { windowMs: 60000, requests: 30 }
    },
    friends: {
        maxContacts: 200,
        maxInvitations: 100,
        invitationLifetimeMs: 604_800_000,
        rateLimit: { windowMs: 60_000, requests: 60 }
    },
    clientSessions: {
        disconnectedRetentionMs: 604_800_000
    },
    stateEventRetention: {
        historyMs: 7_776_000_000,
        heartbeatMs: 172_800_000
    },
    stateApi: {
        strictReadAuthorization: false,
        rateLimits: {
            windowMs: 60_000,
            request: 300,
            eventList: 60,
            refusedLogin: 6_000
        },
        circuitBreaker: {
            failureThreshold: 10,
            openDurationMs: 10_000,
            resetDurationMs: 10_000,
            samplingDurationMs: 10_000
        }
    },
    group: {
        roomOwnedAppDataBindings: [],
        roomLobbyPoliciesByApplication: {},
        eventHandoverWindowMs: 600_000,
        eventOrganizerIdsByApplication: {},
        sessionOfferWindowsByApplication: {},
        guestTransferWindowMsByApplication: {},
        guestBookingByApplication: {},
        guestEventPoliciesByApplication: {},
        eventInvitationScopes: [],
        temporaryRoomPoliciesByApplication: {},
        defaultMaxMembers: 256,
        currentSnapshotCacheMaxEntries: 512,
        admission: {
            windowMs: 60_000,
            joinPrincipal: 60,
            joinGroup: 600,
            presencePrincipal: 120,
            presenceGroup: 1_200
        }
    },
    topology: {
        planning: {
            topologyKind: 'auto',
            degreeLimit: 5,
            rttReportingDegreeLimit: 5,
            treeMinSize: 5,
            meshMinSize: 16,
            meshParamK: 2,
            meshExitWidth: 4,
            treeExitWidth: 0,
            rttReplanMinimumLayoutAgeMs: 15_000
        },
        recompute: {
            formationDebounceMs: 500,
            formationMaxWaitMs: 4_500
        },
        rttRefinement: {
            minIntervalMs: 30_000,
            vivaldiDeltaThresholdMs: 5
        },
        replay: {
            mode: 'enabled',
            queueWorkers: 'enabled'
        },
        queueResilience: {
            failureThreshold: 10,
            openDurationMs: 10_000,
            resetDurationMs: 10_000,
            samplingDurationMs: 10_000
        },
        delivery: {
            publicationRetentionMs: 86_400_000,
            heartbeatIntervalMs: 10_000,
            leaseDurationMs: 30_000,
            antiEntropyIntervalMs: 1_000,
            pageSize: 100,
            maxPagesPerTurn: 10,
            maxEntriesPerTurn: 1_000,
            compactionIntervalMs: 60_000,
            compactionPageSize: 1_000,
            reconnectBatchWindowMs: 25,
            consumerRetentionMs: 86_400_000
        }
    },
    appInbox: {
        retry: { maxAttempts: 20, maxDelayMs: 30_000, conflictMaxDelayMs: 250 },
        phaseTiming: false,
        newLaneConcurrency: 4,
        newLaneHeldRows: 16,
        completionWait: {
            maxElapsedMs: 30_000,
            retryIntervalMs: 250,
            maxRetryIntervalMs: 1_000,
            jitterRatio: 0.1
        },
        finishedRetentionMs: 86_400_000
    },
    ice: {
        mode: 'local',
        region: 'eu',
        cacheTtlMs: 300_000,
        rateLimit: {
            windowMs: 60_000,
            requests: 20
        }
    },
    crdt: {
        documentTypePolicies: [
            { documentType: '*', rollout: 'disabled' }
        ]
    },
    grantedWsTopics: [],
    roomScopedWsTopics: [],
    wsCapacityLimits: {},
    blackBox: {
        operatorToken: {
            mode: 'disabled',
            allowedClientIds: [],
            ttlMs: 86_400_000
        },
        pgliteEvidence: {
            mode: 'disabled',
            pollIntervalMs: 25
        }
    },
    observability: {
        timingLogs: true,
        heapSampleIntervalMs: 30_000,
        startupSummary: true
    },
    replicaLink: {}
};

export function validConfigurationDefaultsSource(): MutableApiV1ConfigurationSourceObject {
    return structuredClone(CONFIGURATION_DEFAULTS_SOURCE);
}

export function validConfigurationProfileSource(): MutableApiV1ConfigurationSourceObject {
    return {
        profile: {
            productionHardening: false
        }
    };
}

export function validConfigurationStaticClientsSource(): readonly ApiV1ConfigurationSourceValue[] {
    return [
        { clientId: 'admin', username: 'admin', password: 'admin-password' },
        { clientId: 'alice', username: 'alice', password: 'alice-password' }
    ];
}

export function validDecodeApiV1ConfigurationInput(): MutableDecodeApiV1ConfigurationInput {
    return {
        hardwareConcurrency: 4,
        profileName: 'dev',
        defaultsSource: validConfigurationDefaultsSource(),
        profileSource: validConfigurationProfileSource(),
        environmentSource: { group: { roomOwnedAppDataBindings: [] } },
        appliedEnvironmentOverrideNames: [],
        secretsSource: {
            authenticationCredentialSecret: CONFIGURATION_SECRET_SENTINELS.authenticationCredentialSecret
        },
        staticClientsSource: validConfigurationStaticClientsSource()
    };
}

export const REPLICA_LINK_ENVIRONMENT = {
    RALLAR_REPLICA_LINK_LISTEN_HOSTNAME: '10.0.0.2',
    RALLAR_REPLICA_LINK_LISTEN_PORT: '8443',
    RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS: 'wss://10.0.0.2:8443',
    RALLAR_REPLICA_LINK_CERTIFICATE_PATH: '/etc/rallar/link.crt',
    RALLAR_REPLICA_LINK_PRIVATE_KEY_PATH: '/etc/rallar/link.key',
    RALLAR_REPLICA_LINK_CA_PATH: '/etc/rallar/link-ca.crt'
} as const;

/** The same six settings as the decoder's environment source holds them. */
export const REPLICA_LINK_SOURCE = {
    listenHostname: '10.0.0.2',
    listenPort: 8443,
    advertisedAddress: 'wss://10.0.0.2:8443',
    certificatePath: '/etc/rallar/link.crt',
    privateKeyPath: '/etc/rallar/link.key',
    certificateAuthorityPath: '/etc/rallar/link-ca.crt'
} as const;

export function validConfigurationEnvironment(
    profile: 'dev' | 'prod' | 'prod-hardened' | 'prod-in-memory' = 'dev'
): Record<string, string> {
    const environment: Record<string, string> = {
        RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON: '[]',
        RALLAR_API_CONFIGURATION_PROFILE: profile,
        RALLAR_AUTH_CREDENTIAL_SECRET: CONFIGURATION_SECRET_SENTINELS.authenticationCredentialSecret
    };
    if (profile === 'prod-hardened') {
        environment.CORS_ORIGINS = 'https://browser.example.test';
    }
    if (profile === 'prod' || profile === 'prod-hardened') {
        return {
            ...environment,
            ...REPLICA_LINK_ENVIRONMENT,
            AUTH_ADMIN_CLIENT_IDS: 'production-operator',
            DATABASE_URL: CONFIGURATION_SECRET_SENTINELS.databaseUrl,
            METERED_API_KEY: CONFIGURATION_SECRET_SENTINELS.meteredApiKey,
            METERED_APP_NAME: 'rallar-production',
            METERED_REGION: 'eu',
            RALLAR_AUTH_CREDENTIAL_SECRET: 'production-auth-credential-secret-at-least-32-characters',
            RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS: 'production-operator',
            RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: CONFIGURATION_SECRET_SENTINELS.blackBoxOperatorTokenSecret
        };
    }
    if (profile === 'prod-in-memory') {
        return {
            ...environment,
            RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: CONFIGURATION_SECRET_SENTINELS.blackBoxOperatorTokenSecret
        };
    }
    return environment;
}
