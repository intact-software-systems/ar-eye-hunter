import type { RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import type { LoginClientData } from '@shared-server/rallar-system/auth/login/authenticate-auth-user.ts';
import type { FriendsConfig } from '@shared-server/rallar-system/friends/friends-mutation-contracts.ts';
import type { EventWebPush } from '@shared-server/rallar-system/room-events/event-web-push.ts';
import type { StateEventRetention } from '@shared-server/rallar-system/state-events/retention/state-event-retention.ts';
import type { TournamentGameProfile } from '@shared-server/rallar-system/tournaments/tournament-game-profile.ts';
import type { PlatformBuild } from '@shared/api/api-config.ts';
import type { SessionOfferWindows } from '@shared/api/group-sessions/session-offer-windows.ts';
import type { MatchmakingPolicy } from '@shared/api/matchmaking/matchmaking-policy.ts';
import type { GuestEventPolicy, TemporaryRoomPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';
import type { RoomLobby } from '@shared/api/room-lobbies/room-lobby.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type { RallarServerWsFanout } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import type { RallarCrdtDocumentTypePolicy } from '@shared/crdt/mod.ts';
import type { WsQueueBoxServerCapacityLimits } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';

import type { NearbyNetworkPolicy } from '../nearby/read-nearby-network.ts';

export interface ApiV1ConfigurationProfile {
    readonly name: 'dev' | 'prod' | 'prod-hardened' | 'prod-in-memory';
    readonly productionHardening: boolean;
    readonly appliedEnvironmentOverrideNames: readonly string[];
}

/**
 * How every WebSocket compresses what it carries: `dedicated` keeps one context per connection in both directions,
 * `shared` keeps none between messages (less memory, more bytes), `off` negotiates no compression.
 */
export type ApiV1WebSocketCompression = 'dedicated' | 'shared' | 'off';

export interface ApiV1HttpConfiguration {
    /** The address the server binds; a host whose proxy reaches it over loopback binds only loopback. */
    readonly hostname: string;
    readonly port: number;
    /** The replicas serving this fleet; each enforces its share of every process-local limit. */
    readonly replicaCount: number;
    readonly corsOrigins: readonly string[];
    readonly preflightMaxAgeSeconds: number;
    /** The bound on the whole graceful stop after SIGTERM or SIGINT. */
    readonly shutdownDeadlineMs: number;
    readonly webSocketCompression: ApiV1WebSocketCompression;
}

export interface ApiV1PublicApiConfiguration {
    readonly apiBaseUrl: string;
    readonly wsBaseUrl: string;
    readonly clockPeerId?: string;
    /** How long an RTC browser keeps routing over the layout a promotion replaced (0 to `MAX_RTC_REPLACED_LAYOUT_OVERLAP_MS`). */
    readonly rtcReplacedLayoutOverlapMs: number;
    /** The checkout the process was started from, which every clock answer states; null when started without one. */
    readonly build: PlatformBuild | null;
}

export interface ApiV1DatabasePoolConfiguration {
    readonly maxConnections: number;
    readonly idleTimeoutSeconds: number;
}

interface ApiV1DatabaseCommonConfiguration {
    readonly applicationPool: ApiV1DatabasePoolConfiguration & {
        readonly statementTimeoutMs: number;
        readonly idleInTransactionTimeoutMs: number;
    };
    readonly listenerPool: ApiV1DatabasePoolConfiguration;
}

export interface ApiV1PostgreSqlDatabaseConfiguration extends ApiV1DatabaseCommonConfiguration {
    readonly mode: 'postgres';
    readonly url: string;
    readonly schemaInitialization: 'disabled';
    readonly pubSub: 'postgres' | 'disabled';
}

export interface ApiV1PGliteFileDatabaseConfiguration extends ApiV1DatabaseCommonConfiguration {
    readonly mode: 'pglite-file';
    readonly dataDirectory: string;
    readonly schemaInitialization: 'auto' | 'disabled';
    readonly pubSub: 'local' | 'disabled';
}

export interface ApiV1PGliteMemoryDatabaseConfiguration extends ApiV1DatabaseCommonConfiguration {
    readonly mode: 'pglite-memory';
    readonly dataDirectory: 'memory://';
    readonly schemaInitialization: 'auto' | 'disabled';
    readonly pubSub: 'local' | 'disabled';
}

export type ApiV1DatabaseConfiguration =
    | ApiV1PostgreSqlDatabaseConfiguration
    | ApiV1PGliteFileDatabaseConfiguration
    | ApiV1PGliteMemoryDatabaseConfiguration;

export interface ApiV1RateLimitConfiguration {
    readonly windowMs: number;
    readonly requests: number;
}

export interface ApiV1AuthenticationRateLimits {
    readonly windowMs: number;
    readonly loginIp: number;
    readonly loginUsername: number;
    readonly registrationIp: number;
    readonly registrationUsername: number;
    readonly webSocketTicket: number;
}

export interface ApiV1AuthenticationConfiguration {
    /** `invitation` takes a new account that brings the invitation code, or an administrator's session. */
    readonly registrationMode: 'public' | 'invitation' | 'admin';
    /** Null leaves `invitation` closed to everyone but an administrator. */
    readonly registrationInvitationCode: string | null;
    readonly staticClientsMode: 'demo' | 'disabled';
    readonly staticClients: readonly LoginClientData[];
    /** The bundled clients while their logins are disabled: a session that names one is not accepted. */
    readonly refusedClientIds: readonly string[];
    readonly adminClientIds: readonly string[];
    readonly credentialSecret: string;
    readonly sessionTtlMs: number;
    readonly webSocketTicketTtlMs: number;
    readonly agentSessionTicketTtlMs: number;
    readonly maxConcurrentPasswordDerivations: number;
    readonly rateLimits: ApiV1AuthenticationRateLimits;
}

export interface ApiV1ClientSessionsConfiguration {
    /** How long a disconnected client session row stays readable before the runtime-state expiry sweep removes it. */
    readonly disconnectedRetentionMs: number;
}

export interface ApiV1StateApiRateLimits {
    readonly windowMs: number;
    readonly request: number;
    readonly eventList: number;
    /** Per address: calls that state a login no check has accepted. */
    readonly refusedLogin: number;
}

export interface ApiV1CircuitBreakerConfiguration {
    readonly failureThreshold: number;
    readonly openDurationMs: number;
    readonly resetDurationMs: number;
    readonly samplingDurationMs: number;
}

export interface ApiV1StateApiConfiguration {
    readonly strictReadAuthorization: boolean;
    readonly rateLimits: ApiV1StateApiRateLimits;
}

export interface ApiV1GroupAdmissionConfiguration {
    readonly windowMs: number;
    readonly joinPrincipal: number;
    readonly joinGroup: number;
    readonly presencePrincipal: number;
    readonly presenceGroup: number;
}

export interface ApiV1GroupConfiguration {
    readonly eventHandoverWindowMs: number;
    readonly eventOrganizerIdsByApplication: Readonly<Record<string, readonly string[]>>;
    readonly sessionOfferWindowsByApplication: Readonly<Record<string, SessionOfferWindows>>;
    readonly guestTransferWindowMsByApplication: Readonly<Record<string, number>>;
    readonly guestBookingByApplication: Readonly<Record<string, boolean>>;
    readonly guestEventPoliciesByApplication: Readonly<Record<string, GuestEventPolicy>>;
    readonly eventInvitationScopes: readonly StateScope[];
    readonly temporaryRoomPoliciesByApplication: Readonly<Record<string, TemporaryRoomPolicy>>;
    readonly roomLobbyPoliciesByApplication: Readonly<Record<string, RoomLobby.Policy>>;
    readonly roomOwnedAppDataBindings: readonly RoomOwnedAppData.Binding[];
    readonly defaultMaxMembers: number | null;
    /**
     * Groups whose current snapshot each process keeps between unchanged revisions. Past it the oldest kept group
     * is dropped and its next read is a full read.
     */
    readonly currentSnapshotCacheMaxEntries: number;
    readonly admission: ApiV1GroupAdmissionConfiguration;
}

export interface ApiV1TopologyPlanningConfiguration {
    readonly topologyKind: 'auto' | 'star' | 'tree' | 'mesh';
    readonly degreeLimit: number;
    readonly rttReportingDegreeLimit: number;
    readonly treeMinSize: number;
    readonly meshMinSize: number;
    readonly meshParamK: number;
    readonly meshExitWidth: number;
    readonly treeExitWidth: number;
    /**
     * How long a planned layout stands before a replan caused only by RTT measurements may replace it
     * (0 to `MAX_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS`); membership and presence changes replan at once.
     */
    readonly rttReplanMinimumLayoutAgeMs: number;
}

export interface ApiV1TopologyRecomputeConfiguration {
    readonly formationDebounceMs: number;
    readonly formationMaxWaitMs: number;
}

export interface ApiV1TopologyRttRefinementConfiguration {
    readonly minIntervalMs: number;
    readonly vivaldiDeltaThresholdMs: number;
}

export interface ApiV1TopologyReplayConfiguration {
    readonly mode: 'enabled' | 'disabled';
    readonly queueWorkers: 'enabled' | 'disabled';
}

export interface ApiV1TopologyDeliveryConfiguration {
    readonly publicationRetentionMs: number;
    readonly heartbeatIntervalMs: number;
    readonly leaseDurationMs: number;
    readonly antiEntropyIntervalMs: number;
    readonly pageSize: number;
    readonly maxPagesPerTurn: number;
    readonly maxEntriesPerTurn: number;
    readonly compactionIntervalMs: number;
    readonly compactionPageSize: number;
    readonly reconnectBatchWindowMs: number;
    readonly consumerRetentionMs: number;
}

export interface ApiV1TopologyConfiguration {
    readonly planning: ApiV1TopologyPlanningConfiguration;
    readonly recompute: ApiV1TopologyRecomputeConfiguration;
    readonly rttRefinement: ApiV1TopologyRttRefinementConfiguration;
    readonly replay: ApiV1TopologyReplayConfiguration;
    readonly queueResilience: ApiV1CircuitBreakerConfiguration;
    readonly delivery: ApiV1TopologyDeliveryConfiguration;
}

export interface ApiV1AppInboxCompletionWaitConfiguration {
    readonly maxElapsedMs: number;
    readonly retryIntervalMs: number;
    readonly maxRetryIntervalMs: number;
    readonly jitterRatio: number;
}

export interface ApiV1AppInboxRetryConfiguration {
    /** Total mutation attempts, including the first delivery. Command expiry can stop work sooner. */
    readonly maxAttempts: number;
    /** Backoff base cap before the existing jitter is applied. */
    readonly maxDelayMs: number;
    /** Final delay cap for classified optimistic conflicts only. */
    readonly conflictMaxDelayMs: number;
}

export interface ApiV1AppInboxConfiguration {
    readonly retry: ApiV1AppInboxRetryConfiguration;
    readonly phaseTiming: boolean;
    /** Distinct-context heads one NEW round claims and runs together (1 to `InboxQueueReader.NEW_CONTEXTS_PER_PASS`). */
    readonly newLaneConcurrency: number;
    /**
     * Claimed AppInbox rows the standing flight holds across passes, computing or waiting for a slot or a predecessor
     * (`newLaneConcurrency` to `InboxQueueReader.MAX_NEW_LANE_HELD_ROWS`).
     */
    readonly newLaneHeldRows: number;
    readonly completionWait: ApiV1AppInboxCompletionWaitConfiguration;
    /**
     * The finished-retention window R (`MIN_APP_INBOX_FINISHED_RETENTION_MS` to `MAX_APP_INBOX_FINISHED_RETENTION_MS`):
     * a command's idempotency record and derived rows expire at its ingress plus R, its fact and result at its
     * completion plus R. A replay before the fact expires returns the stored result; after it the command executes
     * again.
     */
    readonly finishedRetentionMs: number;
}

interface ApiV1IceCommonConfiguration {
    readonly cacheTtlMs: number;
    readonly rateLimit: ApiV1RateLimitConfiguration;
}

export interface ApiV1LocalIceConfiguration extends ApiV1IceCommonConfiguration {
    readonly mode: 'local';
}

export interface ApiV1MeteredTurnAccount {
    readonly appName: string;
    readonly apiKey: string;
    readonly region: string;
}

export interface ApiV1MeteredIceConfiguration extends ApiV1IceCommonConfiguration, ApiV1MeteredTurnAccount {
    readonly mode: 'metered';
}

export interface ApiV1CloudflareIceConfiguration extends ApiV1IceCommonConfiguration {
    readonly mode: 'cloudflare';
    readonly keyId: string;
    readonly apiToken: string;
    /** Given out only while Cloudflare gives no credentials (RTC4); undefined when no Metered account is set. */
    readonly reserve: ApiV1MeteredTurnAccount | undefined;
}

export type ApiV1IceConfiguration =
    | ApiV1LocalIceConfiguration
    | ApiV1MeteredIceConfiguration
    | ApiV1CloudflareIceConfiguration;

export interface ApiV1CrdtConfiguration {
    readonly documentTypePolicies: readonly RallarCrdtDocumentTypePolicy[];
}

/** A room topic api-v1 installs with `scope: 'room'`: a send on it names its room. */
export interface ApiV1RoomWsTopicConfiguration {
    readonly topicId: string;
    readonly typeId?: string;
    readonly fanout: RallarServerWsFanout;
}

/** One installed with `participation: 'members'`. */
export interface ApiV1RoomScopedWsTopicConfiguration extends ApiV1RoomWsTopicConfiguration {
    /**
     * Lets a page send with `reliability: 'fast'` on it (D1425); only beside the fan-out `live-only`. An entry decides
     * over the topic's name (D1522).
     */
    readonly allowsFast?: boolean;
}

/** A room topic api-v1 installs with `participation: 'granted'` (D499): only grant holders publish and subscribe. */
export interface ApiV1GrantedWsTopicConfiguration extends ApiV1RoomWsTopicConfiguration {
    readonly serverProducerIds: readonly string[];
}

export interface ApiV1DisabledOperatorTokenConfiguration {
    readonly mode: 'disabled';
    readonly allowedClientIds: readonly string[];
    readonly ttlMs: number;
}

export interface ApiV1EnabledOperatorTokenConfiguration {
    readonly mode: 'enabled';
    readonly allowedClientIds: readonly string[];
    readonly ttlMs: number;
    readonly secret: string;
}

export type ApiV1OperatorTokenConfiguration =
    | ApiV1DisabledOperatorTokenConfiguration
    | ApiV1EnabledOperatorTokenConfiguration;

export interface ApiV1DisabledPGliteEvidenceConfiguration {
    readonly mode: 'disabled';
    readonly pollIntervalMs: number;
}

export interface ApiV1DirectoryPGliteEvidenceConfiguration {
    readonly mode: 'directory';
    readonly directory: string;
    readonly pollIntervalMs: number;
}

export type ApiV1PGliteEvidenceConfiguration =
    | ApiV1DisabledPGliteEvidenceConfiguration
    | ApiV1DirectoryPGliteEvidenceConfiguration;

export interface ApiV1BlackBoxConfiguration {
    readonly operatorToken: ApiV1OperatorTokenConfiguration;
    readonly pgliteEvidence: ApiV1PGliteEvidenceConfiguration;
}

export interface ApiV1ObservabilityConfiguration {
    readonly timingLogs: boolean;
    /** While timing logs are on, the API logs one heap sample per interval (1 000 to 3 600 000). */
    readonly heapSampleIntervalMs: number;
    readonly startupSummary: boolean;
}

/**
 * The links between API processes (live delivery, slice 3). They are on when all six settings are given and off
 * when none is; a part of them is a configuration error. There is no mode without mutual TLS.
 */
export type ApiV1ReplicaLinkConfiguration =
    | Readonly<{ mode: 'disabled'; }>
    | ApiV1MutualTlsReplicaLinkConfiguration;

export interface ApiV1MutualTlsReplicaLinkConfiguration {
    readonly mode: 'mutual-tls';
    /** The address the link listener binds: one only the other API hosts reach, never a public one. */
    readonly listenHostname: string;
    readonly listenPort: number;
    /** The `wss:` address the other processes dial; its host is one this host's certificate names. */
    readonly advertisedAddress: string;
    readonly certificatePath: string;
    readonly privateKeyPath: string;
    readonly certificateAuthorityPath: string;
}

export interface ApiV1FriendsConfiguration extends FriendsConfig {
    readonly rateLimit: ApiV1RateLimitConfiguration;
}

export interface ApiV1PartiesConfiguration {
    readonly maxInvitations: number;
    readonly invitationLifetimeMs: number;
    readonly rateLimit: ApiV1RateLimitConfiguration;
}

export interface ApiV1MatchmakingConfiguration {
    readonly defaultPolicy: MatchmakingPolicy;
    readonly policiesByApplication: Readonly<Record<string, MatchmakingPolicy>>;
    readonly rateLimit: ApiV1RateLimitConfiguration;
}

export interface ApiV1TournamentConfiguration {
    readonly profiles: readonly TournamentGameProfile[];
    readonly rateLimit: ApiV1RateLimitConfiguration;
}

export interface ApiV1NearbyConfiguration {
    readonly scopes: readonly StateScope[];
    readonly policy: NearbyNetworkPolicy;
}

export interface ApiV1Configuration {
    readonly nearby: ApiV1NearbyConfiguration | null;
    readonly webPush: EventWebPush.Credentials | null;
    readonly profile: ApiV1ConfigurationProfile;
    readonly http: ApiV1HttpConfiguration;
    readonly publicApi: ApiV1PublicApiConfiguration;
    readonly database: ApiV1DatabaseConfiguration;
    readonly authentication: ApiV1AuthenticationConfiguration;
    readonly clientSessions: ApiV1ClientSessionsConfiguration;
    /** How long room and player events stay (D1472). Each limit outlasts `appInbox.finishedRetentionMs` by a day. */
    readonly stateEventRetention: StateEventRetention.Limits;
    readonly stateApi: ApiV1StateApiConfiguration;
    readonly friends: ApiV1FriendsConfiguration;
    readonly matchmaking: ApiV1MatchmakingConfiguration;
    readonly tournaments: ApiV1TournamentConfiguration;
    readonly parties: ApiV1PartiesConfiguration;
    readonly group: ApiV1GroupConfiguration;
    readonly topology: ApiV1TopologyConfiguration;
    readonly appInbox: ApiV1AppInboxConfiguration;
    readonly ice: ApiV1IceConfiguration;
    readonly crdt: ApiV1CrdtConfiguration;
    readonly grantedWsTopics: readonly ApiV1GrantedWsTopicConfiguration[];
    /** Installed with `participation: 'members'`: a send reaches every live session of the room's active members. */
    readonly roomScopedWsTopics: readonly ApiV1RoomScopedWsTopicConfiguration[];
    /** The WS server's capacity figures, the ruled defaults under what the configuration names; restart-only. */
    readonly wsCapacityLimits: WsQueueBoxServerCapacityLimits;
    readonly blackBox: ApiV1BlackBoxConfiguration;
    readonly observability: ApiV1ObservabilityConfiguration;
    readonly replicaLink: ApiV1ReplicaLinkConfiguration;
}
