import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALNackReason } from '../../al-contracts/al-control.ts';
import type { ALMessageRejection } from '../../al-contracts/al-message-persistence-validation.ts';
import type { ALOutboundAdmittedConnection } from '../../alm/outbound/admission/admitted-connections/al-outbound-admitted-connections.ts';
import type { ALAccountViewAuthority } from '../../alm/outbound/admission/al-outbound-scope-authority.ts';
import type { ALSessionInvalidationAuthority } from '../../alm/outbound/admission/al-session-invalidation-authority.ts';
import type { StateScope } from '../../api/state-types.ts';
import type { ConnectionContext } from '../../websocket/json-web-socket-server.ts';

export interface WsServerInboundConnectionScopeProof {
    readonly scope: StateScope;
    /** Present when the connection's authenticated principal is known. Required for principal publication. */
    readonly principalId?: string;
    readonly expiresAtEpochMs: number;
    /**
     * The number the connection's connect gave it, `ClientSession.generationVersion`: larger is newer. Absent on a
     * server that numbers no connection, whose sockets no named connection refuses.
     */
    readonly generationVersion?: number;
}

export interface WsServerInboundConnectionScopeReader {
    readAuthenticatedConnectionScope(connection: ConnectionContext): WsServerInboundConnectionScopeProof | undefined;
}

export interface WsServerResolvedRecipient {
    readonly peerId: string;
    readonly connectionId: string;
}

export type WsServerLiveSendStatus =
    | 'sent-live'
    | 'expired'
    | 'no-recipients'
    | 'partial-failure'
    | 'failed';

export interface WsServerLiveSendFailure {
    readonly peerId: string;
    readonly connectionId: string;
    readonly reason: string;
}

export interface WsServerLiveSendResult {
    readonly status: WsServerLiveSendStatus;
    readonly message: ALMessage;
    readonly recipients: readonly WsServerResolvedRecipient[];
    readonly recipientCount: number;
    readonly sentCount: number;
    readonly failedCount: number;
    readonly failures: readonly WsServerLiveSendFailure[];
    /** The recipients a later row of the message's track already reached: sent nothing, so outside its audience. */
    readonly belowPositionPeerIds: readonly string[];
    /** The sessions whose open socket here is older than the connection the row names: sent nothing. */
    readonly supersededPeerIds: readonly string[];
}

export interface WsServerLiveSendInputDto {
    readonly sessionInvalidation?: ALSessionInvalidationAuthority;
    readonly accountView?: ALAccountViewAuthority;
    readonly message: ALMessage;
    /** A cluster notice's already resolved deadline; ordinary live sends derive one from the message. */
    readonly expiresAtMs?: number;
    readonly recipientSessionIds?: readonly string[];
    readonly roomSessionGenerations?: Readonly<Record<string, string>>;
    readonly admittedPeerIds?: readonly string[];
    /** The connection the producer admitted each named session on; an older socket of that session is refused. */
    readonly admittedConnections?: Readonly<Record<string, ALOutboundAdmittedConnection>>;
    /** The scope a producer proved for a unicast that names no group; a unicast naming a group takes its groupRef's. */
    readonly inboundScope?: StateScope | null;
    /** Rechecked at the final send for every fixed, scoped cluster notice audience. */
    readonly recipientScope?: StateScope;
    readonly recipientPrincipalId?: string;
    /** Broad notices still require a current authenticated connection, without inventing a scope. */
    readonly requireAuthenticatedRecipient?: boolean;
    /**
     * The positions the row's first dequeue recorded, from which each recipient's copy takes its entry; `null` for a
     * send no recording covers, which every recipient receives as it is.
     */
    readonly sentPositions: Readonly<Record<string, number>> | null;
}

export interface WsServerTargetResolver {
    readonly resolvePeerRecipients?: (
        peerId: string,
        message: ALMessage
    ) => readonly WsServerResolvedRecipient[];
    readonly resolveGroupRecipients?: (
        groupId: string,
        message: ALMessage
    ) => readonly WsServerResolvedRecipient[];
    readonly resolveBroadcastRecipients?: (
        scope: 'room' | 'world' | 'all' | 'principal',
        message: ALMessage
    ) => readonly WsServerResolvedRecipient[];
    readonly resolvePeerIdForConnection?: (
        connectionId: string,
        message: ALMessage
    ) => string | undefined;
    /**
     * Whether the message reaches only the audience frozen at its admission: its recipients are never resolved from
     * its targets, and with no admitted audience it reaches nobody (a granted topic, D487).
     */
    readonly requiresFrozenAudience: (message: ALMessage) => boolean;
}

/** The sessions a dispatch step re-checks for the row it sends: the row's captured audience, in its scope. */
export interface CapturedWsRecipientEligibilityInputDto {
    readonly message: ALMessage;
    readonly candidateSessionIds: readonly string[];
    readonly recipientScope: StateScope | undefined;
    /** The connection generation the row captured for each candidate (a granted topic's row); null when it captured none. */
    readonly capturedConnectionGenerationIds: Readonly<Record<string, string>> | null;
}

/**
 * The per-attempt re-check of a captured audience (D498): the candidates still eligible as of one read of the presence
 * it judges by. It rejects when the read fails or finds no room, so the row is kept for its retry.
 */
export type WsCapturedRecipientEligibilityFilter = (
    input: CapturedWsRecipientEligibilityInputDto
) => Promise<readonly string[]>;

/**
 * What judges a captured audience: durable presence anywhere, this instance's open sockets, or for a kept copy the
 * right to read it.
 */
export type WsCapturedPresence = 'durable' | 'local' | 'keptCopy';

export interface WsCapturedRecipientEligibilityFilters {
    /**
     * The candidates with a live connection generation anywhere, and for a granted row a live subscription at the
     * captured generation.
     */
    readonly durable: WsCapturedRecipientEligibilityFilter;
    /**
     * The socket filter, then for a granted row a fresh read of its live subscriptions: a send that carries no judgement
     * of its attempt (a held send, a notice without one).
     */
    readonly local: WsCapturedRecipientEligibilityFilter;
    /** The candidates whose socket on this instance is open and scope-eligible; reads nothing. */
    readonly socket: WsCapturedRecipientEligibilityFilter;
    /**
     * The candidates the room's audience holds before a topic's subscriptions narrow it: authorized members whose
     * session is live, with a live connection generation anywhere.
     */
    readonly roomAudience: WsCapturedRecipientEligibilityFilter;
    /**
     * The candidates that may still read a room copy kept for them (D1491): for a granted row what `local` keeps, its
     * publisher with a session in the room or without; for any other the sockets open here whose principal is an active
     * member of the active room, present in it or not.
     */
    readonly keptCopy: WsCapturedRecipientEligibilityFilter;
}

export type WsOutboxDeliveryOutcome =
    | Readonly<{
        status: 'sent';
        messageId: string;
    }>
    | Readonly<{
        status: 'no-current-recipient';
        messageId: string;
    }>
    | Readonly<{
        status: 'retryable-transport-failure';
        messageId: string;
        reason: string;
    }>;

export type WsDeliveryDiagnosticsEvent =
    | Readonly<{
        kind: 'live-send';
        topicId: string;
        recipientCount: number;
    }>
    | Readonly<{
        kind: 'outbox-send';
        topicId: string;
    }>
    | Readonly<{
        kind: 'no-local-recipient';
        topicId: string;
    }>
    /**
     * A room publication sent live-only (fanout `live-only`, not through the outbox) whose audience, when read, names no
     * session but its sender's own.
     */
    | Readonly<{ kind: 'room-publication-no-recipient'; }>
    /**
     * A unicast for a session whose connection this process holds, not written to it because the process's own lease
     * was not valid (D1254).
     */
    | Readonly<{ kind: 'unicast-refused-lease-lapsed'; }>
    | Readonly<{ kind: 'live-resend'; outcome: 'republished'; recipientCount: number; }>
    | Readonly<{ kind: 'live-resend'; outcome: 'failed' | 'held-pass' | 'late-resend' | 'dropped-at-deadline'; }>
    | Readonly<{
        kind: 'live-resend';
        outcome: 'not-scheduled';
        reason: 'full' | 'owner-full' | 'reference-too-long' | 'member-id-too-long' | 'failed';
    }>;

export type WsDeliveryDiagnosticsSink = (event: WsDeliveryDiagnosticsEvent) => void;

export type WsServerInboundAuthorization =
    | Readonly<{
        authorized: true;
        /** Absent when the authorizer resolved no room audience: the target resolver owns delivery. */
        roomAudience?: WsServerRoomAudience;
        /**
         * The message goes to the fast callback and into no store: a live value the server passes on at once (D1514). Its
         * room was not asked yet, which that delivery does.
         */
        isPassedOnDirectly?: true;
    }>
    | Readonly<{
        authorized: false;
        reason: ALNackReason;
        rejectionCode?: ALMessageRejection['code'];
        logMessage: string;
        sendNack: boolean;
        serverSnapshotVersion?: number;
    }>;

/** The authorized room sessions, read at one snapshot version. */
export interface WsServerRoomAudience {
    readonly recipientPeerIds: readonly string[];
    /**
     * 1 or more: a group's first snapshot is version 1 (`nextInitialGroupSnapshotVersion`), and a receipt that read no
     * room carries 0 (`WS_QUEUE_BOX_SERVER_NO_ROOM_SNAPSHOT_VERSION`).
     */
    readonly snapshotVersion: number;
}

export interface WsServerInboundAuthorizer {
    /** Whether a refusal answers its origin with a NACK; the service's addressee refusal follows it too (C3). */
    readonly sendNacks: boolean;
    authorize(message: ALMessage): Promise<WsServerInboundAuthorization>;
}
