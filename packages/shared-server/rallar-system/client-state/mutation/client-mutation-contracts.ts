import { type PersistedAuthSession } from '@shared-server/rallar-system/auth/persistence/persisted-auth-session.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type {
    ClientEvent,
    ClientInstance,
    ClientPlatform,
    ClientPresenceState,
    ClientPrincipal,
    ClientPrincipalRef,
    ClientPrincipalStatus,
    ClientSession,
    ClientSnapshot,
    ClientTransport
} from '@shared/api/client-types.ts';
import type { RuntimeStateGuardedBatchWrite } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type { RuntimeStateObservations } from '../../../runtime-state/observation/runtime-state-observation.ts';
import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateEntry } from '../../../runtime-state/runtime-state-repository.ts';
import type { AppOutboxInsert } from '../../app-outbox/app-outbox-insert.ts';
import type {
    AuthWsTicketConsumptionClaim,
    AuthWsTicketConsumptionRead
} from '../../auth/ws-ticket/auth-ws-ticket-consumption.ts';
import type { FriendsPresenceRead } from '../../friends/compute-friends-presence-publication.ts';
import type { GroupStateMembership } from '../../group-state/persistence/membership/group-state-membership.ts';
import type { PartyMemberViewRead } from '../../parties/party-member-view-publication.ts';
import type { JsonWireObject } from '../../protocol/json-wire-identity.ts';
import type { ComputedClientStateSync } from '../../state-sync/state-sync-entry-computation.ts';
import type { PrincipalAudienceSessions } from '../../state-sync/state-sync-principal-audience.ts';
import type { ViewWatchSessionCleanupRead } from '../../view-watch/view-watch-session-cleanup.ts';
import type { GuardedViewPublication } from '../../websocket/outbox/guarded-view-publication.ts';
import type {
    WsSessionGenerationLifecycleRead,
    WsSessionHighWaterIdentity
} from '../../websocket/ws-session-generation-computation.ts';
import type {
    WsConnectionHolderRecordEntry,
    WsConnectionHolderRecordRef
} from '../connection-holder/ws-connection-holder-record.ts';
import type {
    ClientMutationIdempotencyRecord,
    ClientMutationReceipt
} from '../persistence/client-state-persistence-contracts.ts';

export type NullableActorInput = Readonly<{
    actorPrincipalId: string | null;
    actorSessionId: string | null;
    reason: string | null;
}>;

export type ClientMutationOperation =
    | 'upsertPrincipal'
    | 'upsertInstance'
    | 'connectSession'
    | 'connectAuthorisedWsSession'
    | 'heartbeatSession'
    | 'disconnectSession'
    | 'disconnectAuthorisedWsSession'
    | 'expireSession';

export const CLIENT_MUTATION_OPERATIONS = new Set<ClientMutationOperation>([
    'upsertPrincipal',
    'upsertInstance',
    'connectSession',
    'connectAuthorisedWsSession',
    'heartbeatSession',
    'disconnectSession',
    'disconnectAuthorisedWsSession',
    'expireSession'
]);
export const CLIENT_PRINCIPAL_STATUSES = new Set(['active', 'disabled', 'deleted']);
export const CLIENT_INSTANCE_STATUSES = new Set(['active', 'revoked', 'retired']);
export const CLIENT_SESSION_STATUSES = new Set(['active', 'disconnected', 'expired']);
export const CLIENT_PRESENCE_STATES = new Set(['online', 'offline', 'away', 'busy']);
export const CLIENT_PLATFORMS = new Set(['web', 'ios', 'android', 'desktop', 'server', 'unknown']);
export const CLIENT_TRANSPORTS = new Set(['ws', 'http', 'rtc', 'unknown']);
export const CLIENT_EVENT_TYPES = new Set([
    'principal-created',
    'principal-updated',
    'principal-disabled',
    'principal-deleted',
    'instance-registered',
    'instance-updated',
    'instance-revoked',
    'session-authenticated',
    'session-connected',
    'session-heartbeat',
    'session-disconnected',
    'session-expired'
]);

export type ClientMutationIssuedSessionAuthority = Readonly<{
    kind: 'issued-session';
    version: 1;
    principalId: string;
    sessionId: string;
    sessionIssuedAtEpochMs: number;
    sessionExpiresAtEpochMs: number;
    applicationId: string;
    workspaceId: string;
    operation: Exclude<ClientMutationOperation, 'expireSession'>;
}>;

export type ClientMutationSystemAuthority = Readonly<{
    kind: 'system';
    version: 1;
    serviceId: string;
    operation: 'expireSession';
}>;

export type ClientMutationAuthority = ClientMutationIssuedSessionAuthority | ClientMutationSystemAuthority;

type ClientMutationCommandBase = Readonly<{
    aggregateRef: ClientPrincipalRef;
    commandId: string;
    requestId: string | null;
    facts: ClientMutationFacts;
    authority: ClientMutationAuthority;
}>;

export type ClientMutationCommand =
    | (
        & ClientMutationCommandBase
        & Readonly<{
            operation: 'upsertPrincipal';
            input:
                & NullableActorInput
                & Readonly<{
                    username: string;
                    displayName: string | null;
                    avatarUrl: string | null;
                    status: ClientPrincipalStatus | null;
                    authProvider: string | null;
                    externalSubjectId: string | null;
                    roles: readonly string[] | null;
                    metadata: JsonWireObject | null;
                    lastSeenAtEpochMs: number | null;
                }>;
        }>
    )
    | (
        & ClientMutationCommandBase
        & Readonly<{
            operation: 'upsertInstance';
            clientInstanceId: string;
            input:
                & NullableActorInput
                & Readonly<{
                    status: ClientInstance['status'] | null;
                    platform: ClientPlatform | null;
                    deviceLabel: string | null;
                    appVersion: string | null;
                    userAgent: string | null;
                    capabilities: readonly string[] | null;
                }>;
        }>
    )
    | (
        & ClientMutationCommandBase
        & Readonly<{
            operation: 'connectSession' | 'connectAuthorisedWsSession';
            clientInstanceId: string;
            sessionId: string;
            input:
                & NullableActorInput
                & Readonly<{
                    generationId: string;
                    presenceState: ClientPresenceState | null;
                    transport: ClientTransport | null;
                    connectionId: string | null;
                    authenticatedAtEpochMs: number | null;
                    connectedAtEpochMs: number | null;
                    lastHeartbeatAtEpochMs: number | null;
                    expiresAtEpochMs: number | null;
                    instancePlatform: ClientPlatform | null;
                    instanceUserAgent: string | null;
                    instanceCapabilities: readonly string[] | null;
                    principalUsername: string | null;
                    principalDisplayName: string | null;
                    principalRoles: readonly string[] | null;
                }>;
        }>
    )
    | (
        & ClientMutationCommandBase
        & Readonly<{
            operation: 'heartbeatSession';
            clientInstanceId: string;
            sessionId: string;
            input:
                & NullableActorInput
                & Readonly<{
                    generationId: string;
                    presenceState: ClientPresenceState | null;
                    lastHeartbeatAtEpochMs: number | null;
                    expiresAtEpochMs: number | null;
                }>;
        }>
    )
    | (
        & ClientMutationCommandBase
        & Readonly<{
            operation: 'disconnectSession' | 'disconnectAuthorisedWsSession';
            clientInstanceId: string;
            sessionId: string;
            input:
                & NullableActorInput
                & Readonly<{
                    generationId: string;
                    disconnectedAtEpochMs: number | null;
                    lastHeartbeatAtEpochMs: number | null;
                    expiresAtEpochMs: number | null;
                }>;
        }>
    )
    | (
        & ClientMutationCommandBase
        & Readonly<{
            operation: 'expireSession';
            clientInstanceId: string;
            sessionId: string;
            input:
                & NullableActorInput
                & Readonly<{
                    generationId: string;
                    generationVersion: number;
                    observedExpiresAtEpochMs: number;
                    expiresAtEpochMs: number;
                }>;
        }>
    );

export type ClientMutationRead = Readonly<{
    authoritySession: PersistedAuthSession | null;
    idempotency: RuntimeStateEntryValue<ClientMutationIdempotencyRecord> | null;
    principal: RuntimeStateEntryValue<ClientPrincipal> | null;
    instance: RuntimeStateEntryValue<ClientInstance> | null;
    session: RuntimeStateEntryValue<ClientSession> | null;
    expiredSessionEntry: RuntimeStateEntry | null;
    /** The generation version of the WebSocket ticket this read's connect consumes, or null when it read no ticket. */
    ticketGenerationVersion: number | null;
    snapshot: ClientSnapshot | null;
    receiptEvent: ClientEvent | null;
    partyMemberView: PartyMemberViewRead | null;
    friendsPresence: FriendsPresenceRead | null;
    viewWatchCleanup: ViewWatchSessionCleanupRead | null;
    audienceObservedAtEpochMs: number;
    audienceGroupMemberships: readonly GroupStateMembership[];
    audienceCoMemberSessions: readonly PrincipalAudienceSessions[];
}>;

export type ClientAuthorisedWsConnectReadInput = Readonly<{
    command: ClientMutationCommand;
    ticketClaim: AuthWsTicketConsumptionClaim;
    lifecycle: WsSessionHighWaterIdentity;
    holder: WsConnectionHolderRecordRef;
}>;

/**
 * An authorised WebSocket connect's ticket, close high-water, holder record and mutation rows, read by one point
 * statement. The holder record is the live one under the command's holder, or null.
 */
export type ClientAuthorisedWsConnectRead = Readonly<{
    ticket: AuthWsTicketConsumptionRead;
    lifecycle: WsSessionGenerationLifecycleRead;
    holder: WsConnectionHolderRecordEntry | null;
    mutation: ClientMutationRead;
}>;

export type ClientMutationFacts = Readonly<{
    nowEpochMs: number;
    serviceId: string;
    wsOutboundAdmissionNamespace: string;
    eventId: string;
    commandHash: string;
    attemptCount: number;
    /**
     * The row number the inbox gave this command's row: greater for a command enqueued later, on every API process.
     * An HTTP connect takes it as its generation's version.
     */
    inboxRowNumber: number;
    /**
     * When the command's idempotency record and the outbox rows it derives expire: its ingress plus
     * `finishedRetentionMs` (the contract on `MIN_APP_INBOX_FINISHED_RETENTION_MS`).
     */
    expireAtEpochMs: number;
    /** How long a session that ended keeps its row before the runtime-state expiry sweep removes it. */
    disconnectedSessionRetentionMs: number;
    traceId: string;
}>;

export type ClientMutationCommandInput = ClientMutationCommand extends infer Command ?
    Command extends ClientMutationCommand ? Omit<Command, 'facts' | 'authority'> :
    never :
    never;

export type ConditionalCandidate<T> =
    | Readonly<{ operation: 'none'; }>
    | Readonly<{ operation: 'insert'; value: T; }>
    | Readonly<{ operation: 'update'; value: T; expectedRevision: number; }>;

export type ClientMutationDomainPersistedNoOp = Readonly<{
    outcome: 'no-op';
    persistIdempotency: true;
    aggregateRef: ClientPrincipalRef;
    idempotency: ClientMutationIdempotencyRecord;
    receipt: ClientMutationReceipt;
    snapshot: ClientSnapshot;
    event: null;
}>;

export type ClientMutationComputedNonPersistedNoOp = Readonly<{
    outcome: 'no-op';
    persistIdempotency: false;
    receipt: ClientMutationReceipt;
    snapshot: ClientSnapshot;
    event: null;
}>;

export type ClientMutationDomainAppliedWrite = Readonly<{
    outcome: 'write';
    principal: Exclude<ConditionalCandidate<ClientPrincipal>, { operation: 'none'; }>;
    instance: ConditionalCandidate<ClientInstance>;
    session: ConditionalCandidate<ClientSession>;
    event: ClientEvent;
    snapshot: ClientSnapshot;
    receipt: ClientMutationReceipt;
    idempotency: ClientMutationIdempotencyRecord | null;
    viewPublication: GuardedViewPublication | null;
    viewObservations: RuntimeStateObservations;
    viewWatchCleanup: RuntimeStateGuardedBatchWrite | null;
    stateSync: readonly ComputedClientStateSync[];
    outbox: readonly ClientMutationOutboxWrite[];
    ownAudienceSessionIds: readonly string[];
    coMemberAudienceSessionIds: readonly string[];
}>;

/** One state-sync message and the outbox row that carries it. */
export interface ClientMutationOutboxWrite {
    readonly write: AppOutboxInsert;
    readonly message: ALMessage;
}

export type ClientRuntimePersistenceOperation =
    | Readonly<{
        kind: 'insert';
        namespace: string;
        key: string;
        value: string;
        expireAtIsoTimestamp: string;
        expectedRevision: null;
    }>
    | Readonly<{
        kind: 'update';
        namespace: string;
        key: string;
        value: string;
        expireAtIsoTimestamp: string;
        expectedRevision: number;
    }>;

export type ClientMutationPersistence = Readonly<{
    runtimeWrites: readonly ClientRuntimePersistenceOperation[];
    outboxWrites: readonly AppOutboxInsert[];
    eventWrite:
        | Readonly<{
            event: ClientEvent;
            workspaceKey: string;
            eventJson: string;
        }>
        | null;
}>;

export type ClientMutationComputedPersistedNoOp =
    & ClientMutationDomainPersistedNoOp
    & Readonly<{ persistence: ClientMutationPersistence; }>;

export type ClientMutationComputedAppliedWrite =
    & ClientMutationDomainAppliedWrite
    & Readonly<{ persistence: ClientMutationPersistence; }>;

export type ClientMutationDomainWrite =
    | ClientMutationDomainAppliedWrite
    | ClientMutationDomainPersistedNoOp;

export type ClientMutationComputedWrite =
    | ClientMutationComputedAppliedWrite
    | ClientMutationComputedPersistedNoOp;

export type ClientMutationComputed =
    | Readonly<{
        outcome: 'replay';
        receipt: ClientMutationReceipt;
        snapshot: ClientSnapshot;
        event: ClientEvent | null;
    }>
    | ClientMutationComputedPersistedNoOp
    | ClientMutationComputedNonPersistedNoOp
    | Readonly<{
        outcome: 'idempotency-conflict';
        existingCommandHash: string;
        receivedCommandHash: string;
    }>
    | ClientMutationComputedAppliedWrite;
