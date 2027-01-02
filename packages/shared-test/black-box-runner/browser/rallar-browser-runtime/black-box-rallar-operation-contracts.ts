import type { AlmFaultRewrite } from '@shared-test/rallar-bb-test/alm/decode-alm-fault-rewrite.ts';
import type { RallarBlackBoxAlmDiagnostics } from '@shared-test/rallar-bb-test/browser/diagnostic-recording/rallar-black-box-alm-diagnostics.ts';
import type { BlackBoxProductSocketAction } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import type {
    RallarMessagePayload,
    RallarMessageReplyOutcome,
    RallarStorageUnavailablePolicy
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarOperationOptions } from '@shared-web/browser/rallar-operation-options.ts';
import type { RallarRtcRoomTransportStatus } from '@shared-web/browser/rallar-rtc-facade.ts';
import type {
    RallarConnectStatus,
    RallarDefaults,
    RallarDirectorRelaySendResult,
    RallarDirectorStatus,
    RallarRealtimeLaneHealth,
    RallarRealtimeSendResult,
    RallarRtcDiagnostics,
    RallarRtcStatus,
    RallarWsStatus
} from '@shared-web/browser/rallar.ts';
import type { RallarRoomLayout } from '@shared-web/browser/rooms/formation/rallar-room-formation-contracts.ts';
import type { ALAckMode, ALReliability } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import type {
    ALDurabilityAlgo,
    ALOwnershipAlgo,
    ALQosPolicyRequest
} from '@shared/al-contracts/al-policy.ts';
import type { ALPublicationPolicy } from '@shared/al-contracts/publication/al-publication-policy.ts';
import type { ALPublicationStageLimits } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import type { ALChannelPurpose } from '@shared/al-contracts/resolve-al-channel-send-defaults.ts';
import type {
    ALDeliveryAdmissionVerdict,
    ALDeliveryAttemptOutcome,
    ALDeliveryEvidence,
    ALDeliveryReceiptEvidence,
    ALDeliveryRefusalReason,
    ALDeliveryState
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOrderedTrackRateLimits } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type { ALVolatileSessionLimits } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupActivationCondition } from '@shared/api/group-lifecycle/activation-status/compute-group-activation-condition.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type {
    GroupFormationOutcome,
    GroupLifecycleState,
    GroupMemberPolicy,
    GroupTopologyReconfigureLanding,
    GroupTransportState
} from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import type { GroupDialLayoutRoles } from '@shared/api/group-lifecycle/resolve-dial-layout-roles.ts';
import type {
    GroupRef,
    GroupSnapshot,
    GroupStateCausalRevision
} from '@shared/api/group-types.ts';
import type { RallarValidationIssue } from '@shared/api/rallar-validation.ts';
import type { HeldTopologyReshapeReason } from '@shared/api/topology-plan/topology-reshape-gate.ts';
import type {
    RallarCrdtDocumentHealth,
    RallarCrdtDocumentRef,
    RallarCrdtDocumentTypePolicy,
    RallarCrdtEncryptionKeyring,
    RallarCrdtJsonValue,
    RallarCrdtOperation,
    RallarCrdtOperationBatch,
    RallarCrdtSyncOptions,
    RallarCrdtSyncResult,
    RallarCrdtTransportStrategy,
    RallarCrdtValidationOptions
} from '@shared/crdt/mod.ts';
import type { RtcDataChannelLaneConfig } from '@shared/services/web-rtc-connection-service.ts';
import type { ScriptedTransportFault, TransportFaultMatch } from '@shared/transport-faults/transport-fault-port.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';

import type { BlackBoxRallarSerializedError } from './black-box-rallar-serialized-error.ts';

export type BlackBoxRallarTransport = 'realtime' | 'messages.rtc' | 'messages.ws';

export interface BlackBoxRallarScope {
    readonly applicationId?: string;
    readonly workspaceId?: string;
}

export interface ResolvedBlackBoxRallarScope {
    readonly applicationId: string;
    readonly workspaceId: string;
}

export interface BlackBoxRallarRoomRef {
    readonly applicationId: string;
    readonly workspaceId?: string;
    readonly groupId: string;
}

/**
 * A connect's selector: the topic or type its lanes hear. `access` names the room channel the page opens on the
 * selector's topic, `members` unless the recipe names `granted`.
 */
export interface BlackBoxRallarMessageSelector {
    readonly topicId: string | undefined;
    readonly typeId: string | undefined;
    readonly access: 'members' | 'granted';
}

export interface BlackBoxRallarConfig extends Pick<RallarOperationOptions, 'rtcCaptureMode' | 'rtcCaptureContext'> {
    readonly apiBaseUrl: string;
    /** Host settings are distinct from the per-operation rtcCaptureMode above. */
    readonly rtc?: Pick<NonNullable<RallarDefaults['rtc']>, 'captureMode'>;
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly scope?: BlackBoxRallarScope;
    readonly roomRef?: BlackBoxRallarRoomRef;
    readonly username?: string;
    readonly password?: string;
    readonly displayName?: string;
    readonly register?: boolean | 'if-needed';
    readonly transport?: BlackBoxRallarTransport;
    readonly laneId?: string;
    readonly openTimeoutMs?: number;
    readonly timeoutMs?: number;
    readonly peerIds?: readonly string[];
    readonly nextHopPeerIds?: readonly string[];
    readonly typeId?: string;
    readonly topicId?: string;
    readonly contextId?: string;
    readonly resourceId?: string;
    readonly messageSelector?: BlackBoxRallarMessageSelector;
    /** The RTC message types a topic-only selector must also hear: the product registers RTC inbox callbacks per type. */
    readonly messageTypeIds?: readonly string[];
    readonly ttlHops?: number;
    readonly ttlMs?: number;
    readonly reliability?: 'best-effort' | 'at-least-once';
    readonly ack?: ALAckMode;
    readonly ownership?: 'shared' | 'exclusive';
    readonly minSnapshotVersion?: number;
    readonly seq?: number;
    readonly orderingKey?: string;
    readonly overlayId?: string;
    readonly fanoutLimit?: number;
    readonly dataChannelLanes?: readonly RtcDataChannelLaneConfig[];
    readonly expectedSessionId?: string;
    readonly leaveRoomOnClose?: boolean;
    readonly logoutOnClose?: boolean;
    /** Harness-only: lowers the volatile bound of the session this connect initialises. */
    readonly almVolatileLimits?: ALVolatileSessionLimits;
    /** Harness-only: lowers the publication stage limits of the session this connect initialises (D477). */
    readonly almPublicationLimits?: ALPublicationStageLimits;
    /** Harness-only: raises or lowers the ordered track rate of the session this connect initialises. */
    readonly almOrderedTrackRate?: ALOrderedTrackRateLimits;
    /** Harness recording only; omission records every ALM event. */
    readonly almDiagnostics?: RallarBlackBoxAlmDiagnostics;
    /**
     * Harness-only: `record` declares a recovery owner on the typed channel this connect subscribes, one that
     * records each invocation as a diagnostic. Absent, the channel declares none, as a product channel by default.
     */
    readonly recoveryOwner?: 'record';
    /**
     * Harness-only: `record` subscribes the page's ordering track break listener when this connect subscribes, and
     * records each skip it is told of as a diagnostic. Absent, the page listens for none, as a product page by default.
     */
    readonly trackBreakListener?: 'record';
    /**
     * Harness-only: `edge` declares every typed channel this connect opens edge-ordered, the one it subscribes and
     * the ones its sends open. Absent, they declare no order, as a product channel by default.
     */
    readonly channelOrder?: 'edge';
    /**
     * Harness-only: `after-suspension` rejoins as the games do once the page lost its connection for good, and when
     * this connect itself failed on a page that was hidden or offline meanwhile. Absent or `none`, a page that sends
     * nothing stays away.
     */
    readonly rejoin?: 'none' | 'after-suspension';
    /**
     * Harness-only: how often this connect's room join may be asked while the server answers 503, each time with the
     * same request id. Absent, it is asked once, as the product's default is.
     */
    readonly roomJoinAttempts?: number;
}

export interface BlackBoxRallarConnectionConfig {
    readonly connection: string;
    readonly actor?: string;
    readonly peerId?: string;
    readonly remotePeerId?: string;
    readonly roomId?: string;
    readonly roomRef?: BlackBoxRallarRoomRef;
    readonly rallar: BlackBoxRallarConfig;
}

export interface BlackBoxRallarSendInput {
    /** Only an implicit, scoped realtime send can wait for the current room's full ready set. */
    readonly waitForReadyPeersMs?: number;
    /** Use the controller's layout agreement in place of a local room wait. */
    readonly layoutBarrierId?: string;
    readonly data?: RallarMessagePayload;
    readonly payload?: RallarMessagePayload;
    readonly laneId?: string;
    readonly roomId?: string;
    readonly roomRef?: BlackBoxRallarRoomRef;
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly scope?: BlackBoxRallarScope;
    readonly peerIds?: readonly string[];
    readonly nextHopPeerIds?: readonly string[];
    readonly remotePeerId?: string;
    readonly typeId?: string;
    readonly topicId?: string;
    readonly contextId?: string;
    readonly resourceId?: string;
    readonly ttlHops?: number;
    readonly ttlMs?: number;
    readonly reliability?: 'best-effort' | 'at-least-once';
    readonly ack?: ALAckMode;
    readonly ownership?: 'shared' | 'exclusive';
    readonly minSnapshotVersion?: number;
    readonly seq?: number;
    readonly orderingKey?: string;
    readonly overlayId?: string;
    readonly fanoutLimit?: number;
    readonly openTimeoutMs?: number;
    readonly key?: string;
    readonly maxAgeMs?: number;
}

export interface BlackBoxRallarEvent {
    readonly kind: 'diagnostic' | 'message' | 'close';
    /** Producer-certified routine progress with no failure or functional evidence; absence is unclassified. */
    readonly routineBrowserDiagnostic?: true;
    readonly topic: string;
    readonly atEpochMs: number;
    readonly connection?: string;
    readonly actor?: string;
    readonly transport?: BlackBoxRallarTransport | 'ws';
    readonly severity?: 'debug' | 'info' | 'warning' | 'error';
    readonly roomId?: string;
    readonly roomRef?: BlackBoxRallarRoomRef;
    readonly scope?: BlackBoxRallarScope;
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly laneId?: string;
    readonly peerId?: string;
    readonly remotePeerId?: string;
    readonly senderId?: string;
    readonly typeId?: string;
    readonly topicId?: string;
    readonly contextId?: string;
    readonly resourceId?: string;
    readonly data?: unknown;
    readonly error?: BlackBoxRallarSerializedError;
}

export interface BlackBoxRallarDocumentFacts {
    readonly timeOrigin: number;
    readonly origin: string;
}

export interface BlackBoxRallarConnectDiagnostics {
    /** Absent when this acquisition installed no harness diagnostics ports. */
    readonly almDiagnostics?: RallarBlackBoxAlmDiagnostics;
    readonly rtcCapture: RtcSignalingDiagnostics.Readout<RtcSignalingDiagnostics.CaptureReceipt>;
    readonly document: BlackBoxRallarDocumentFacts;
    readonly status: 'connected';
    readonly connection: string;
    readonly actor?: string;
    readonly transport: BlackBoxRallarTransport;
    readonly roomId?: string;
    readonly roomRef?: BlackBoxRallarRoomRef;
    readonly scope?: BlackBoxRallarScope;
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly clientId: string;
    readonly sessionId: string;
    readonly username: string;
    readonly laneId?: string;
    readonly typeId?: string;
    readonly topicId?: string;
    readonly wsStatus: RallarWsStatus;
    readonly rtcStatus: RallarRtcStatus;
    readonly health: readonly RallarRealtimeLaneHealth[];
}

export interface BlackBoxRallarAuthenticateDiagnostics {
    readonly status: 'authenticated';
    readonly connection: string;
    readonly actor?: string;
    readonly roomRef?: BlackBoxRallarRoomRef;
    readonly scope?: BlackBoxRallarScope;
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly clientId: string;
    readonly sessionId: string;
    readonly username: string;
}

/** Each optional field appears only when the connection or the send names that scope. */
export interface BlackBoxRallarSendScopeDiagnostics {
    readonly connection: string;
    readonly actor: string | undefined;
    readonly roomId: string | undefined;
    readonly roomRef?: BlackBoxRallarRoomRef;
    readonly scope?: BlackBoxRallarScope;
    readonly applicationId?: string;
    readonly workspaceId?: string;
}

export interface BlackBoxRallarRealtimeSelection {
    readonly source: 'explicit' | 'room-ready' | 'global-ready';
    /** Absent for unscoped sends or when an explicit send could not observe the room. */
    readonly room?: Pick<
        RallarRtcRoomTransportStatus,
        'state' | 'desiredPeerIds' | 'readyPeerIds' | 'acceptedLayoutIdentity'
    >;
}

export interface BlackBoxRallarRealtimeSendDiagnostics extends BlackBoxRallarSendScopeDiagnostics {
    readonly status: 'sent' | 'no-peers';
    readonly transport: Exclude<BlackBoxRallarTransport, 'messages.rtc'>;
    readonly laneId: string;
    readonly peerIds: readonly string[];
    readonly selection: BlackBoxRallarRealtimeSelection;
    readonly results: readonly RallarRealtimeSendResult[];
    readonly health: readonly RallarRealtimeLaneHealth[];
}

export interface BlackBoxRallarMessagesRtcSendDiagnostics extends BlackBoxRallarSendScopeDiagnostics {
    readonly transport: 'messages.rtc';
    readonly typeId: string;
    readonly topicId: string | undefined;
    readonly contextId: string | undefined;
    readonly resourceId: string | undefined;
    readonly minSnapshotVersion: number | undefined;
    readonly nextHopPeerIds: readonly string[] | undefined;
    readonly message: BlackBoxRallarDeliveryObservation;
    readonly health: readonly RallarRealtimeLaneHealth[];
}

export type BlackBoxRallarSendDiagnostics =
    | BlackBoxRallarRealtimeSendDiagnostics
    | BlackBoxRallarMessagesRtcSendDiagnostics;

/** The room fields appear only when the send names a room or an application. */
export interface BlackBoxRallarWsSendDiagnostics {
    readonly rtcCapture: RtcSignalingDiagnostics.Readout<RtcSignalingDiagnostics.CaptureReceipt>;
    readonly status: 'sent';
    readonly connection: string;
    readonly actor: string | undefined;
    readonly transport: 'ws';
    readonly roomId: string | undefined;
    readonly roomRef?: BlackBoxRallarRoomRef;
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly scope: 'room' | 'world';
    readonly typeId: string;
    readonly topicId: string | undefined;
    readonly contextId: string | undefined;
    readonly resourceId: string | undefined;
    readonly minSnapshotVersion: number | undefined;
    readonly result: BlackBoxRallarDeliveryObservation;
    readonly wsStatus: RallarWsStatus;
    readonly rtcStatus: RallarRtcStatus;
}

/**
 * One session of a fixed audience by lane role, among the room's other live sessions of another principal: `receiver`
 * is the one such session, or the room's leader when there are several, and `recipient-b` the one beside the leader.
 */
export type BlackBoxRallarRecipientPeer = 'receiver' | 'recipient-b';

export interface BlackBoxRallarMessageSendInput {
    readonly timeoutMs: number;
    readonly connection: string;
    readonly carrier: 'ws' | 'rtc' | 'rtc-with-ws-fallback';
    readonly typeId: string;
    readonly topicId: string | undefined;
    readonly payload: RallarMessagePayload;
    /** Absent, a send to a `toPeer` opens a `command` channel and any other a `notification` one. */
    readonly purpose: ALChannelPurpose | undefined;
    /** Stated exactly when `purpose` is `live`: the pacing the live channel declares. */
    readonly publication: ALPublicationPolicy | undefined;
    readonly roomRef: BlackBoxRallarRoomRef | undefined;
    readonly scope: 'room' | 'world' | 'principal' | undefined;
    /** With scope `principal`: the principal whose live sessions in the room the send reaches. */
    readonly principalId: string | undefined;
    /** Absent, the send names no fixed audience by lane role; present, one or two distinct roles. */
    readonly recipientPeers: readonly BlackBoxRallarRecipientPeer[] | undefined;
    /** Absent, the send skips no session by lane role; present, one or two distinct roles it skips. */
    readonly exceptPeers: readonly BlackBoxRallarRecipientPeer[] | undefined;
    /** Absent, the send names no fixed audience by principal; present, the room's live sessions of these principals. */
    readonly recipientPrincipalIds: readonly string[] | undefined;
    /** Absent, the send is `shared`. */
    readonly ownership: ALOwnershipAlgo | undefined;
    /** Absent, the product mints a fresh resource per send. */
    readonly resourceId: string | undefined;
    readonly reliability: ALReliability | undefined;
    readonly ack: ALAckMode | undefined;
    /** Absent, the send is volatile. */
    readonly durability: ALDurabilityAlgo | undefined;
    /** Absent, the channel refuses a durable send its storage cannot take. */
    readonly onStorageUnavailable: RallarStorageUnavailablePolicy | undefined;
    readonly ttlMs: number | undefined;
    readonly orderingKey: string | undefined;
    readonly seq: number | undefined;
    readonly handleId: string;
    /** Absent, the send addresses its scope. */
    readonly toPeer: 'server' | 'receiver' | undefined;
    /** Absent, the product stamps the sender's own room version. */
    readonly minSnapshotVersion: BlackBoxRallarMessageSnapshotFloor | undefined;
    /** Absent, the product normalizes the QoS the delivery options imply. */
    readonly qos: Required<Pick<ALQosPolicyRequest, 'ack'>> | undefined;
    /** Absent, the product's repair budget; stated, the typed send requests `retransmit` with it beside any `qos.ack`. */
    readonly maxRepairs: number | undefined;
    /** Absent, no supersedence; stated, the typed send requests `latest-wins` with it beside any other QoS. */
    readonly supersedenceKey: string | undefined;
    /** Absent, the send's value is its handle's; `call-refused`, only a validation refusal of the call is its value. */
    readonly observe: 'call-refused' | undefined;
}

/** A send its call refused opens no handle: it reports the refusal's issues, in order, without their message text. */
export interface BlackBoxRallarMessageCallRefusalDiagnostics {
    readonly handleId: string;
    readonly carrier: BlackBoxRallarMessageSendInput['carrier'];
    readonly callRefusal: readonly Pick<RallarValidationIssue, 'path' | 'code'>[];
}

/** A harness floor: `aboveCurrentBy` resolves against the sender's room version at send time. */
export type BlackBoxRallarMessageSnapshotFloor =
    | Readonly<{ absolute: number; }>
    | Readonly<{ aboveCurrentBy: number; }>;

export interface BlackBoxRallarMessageReplayTarget {
    readonly handleId: string;
    readonly carrier: ALDeliveryCarrier;
}

/** A `messages.send` that names only the earlier handle and the carrier its captured envelope is re-admitted on. */
export interface BlackBoxRallarMessageReplayInput {
    readonly timeoutMs: number;
    readonly connection: string;
    readonly replayOnCarrier: BlackBoxRallarMessageReplayTarget;
}

/** A replay opens no handle of its own: it reports the replayed handle and the carrier admission's verdict. */
export interface BlackBoxRallarMessageReplayDiagnostics {
    readonly handleId: string;
    readonly msgId: string;
    readonly carrier: ALDeliveryCarrier;
    readonly verdict: ALDeliveryAdmissionVerdict['kind'];
    /** The verdict's own detail; undefined for `admitted`, `duplicate` and `pending`, which carry none. */
    readonly reason: string | undefined;
}

/**
 * A harness capability, not a product path: one raw control envelope under the authored `msgId`, shaped as the ACK of
 * `ackedMsgId` from this session and carrying `typeId`, admitted on `carrier` for `toPeerId`, the sender of that message.
 * The envelope carries the trace of `ackedMsgId`, which the page knows from a message it received or sent; a page that
 * knows neither refuses the control.
 */
export interface BlackBoxRallarControlSubmitInput {
    readonly carrier: ALDeliveryCarrier;
    readonly typeId: string;
    readonly msgId: string;
    readonly ackedMsgId: string;
    readonly toPeerId: string;
    /** The recipient the ACK speaks for; absent: this page's own session. */
    readonly logicalRecipientPeerId?: string;
}

/** The raw control once the page knows its session: the recipient the ACK speaks for, the session itself when the recipe named none. */
export interface BlackBoxRallarRawControl extends Omit<BlackBoxRallarControlSubmitInput, 'logicalRecipientPeerId'> {
    readonly logicalRecipientPeerId: string;
}

/** The raw control opens no handle: it reports its own identity and the verdict of the carrier admission. */
export interface BlackBoxRallarControlSubmitDiagnostics {
    readonly msgId: string;
    readonly typeId: string;
    readonly carrier: ALDeliveryCarrier;
    readonly verdict: ALDeliveryAdmissionVerdict['kind'];
    /**
     * The verdict's own detail, undefined for `admitted`, `duplicate` and `pending`, which carry none; or the
     * harness's own `acked-message-unknown`, on a refusal before any admission.
     */
    readonly reason: string | undefined;
    /** The trace the envelope carried, that of the acknowledged message; undefined when the control was refused unadmitted. */
    readonly traceId: string | undefined;
}

export interface BlackBoxRallarMessageSendDiagnostics {
    readonly handleId: string;
    readonly msgId: string;
    readonly carrier: BlackBoxRallarMessageSendInput['carrier'];
    readonly status: ALDeliveryState;
    readonly reason: string | undefined;
    /** The handle's: the trace the page minted for this send. */
    readonly traceId: string;
    /** The handle's correlation: the send's own `msgId` unless the send named one. */
    readonly corrId: string;
}

export interface BlackBoxRallarDeliveryObservation
    extends
        ALDeliveryReceiptEvidence,
        Pick<ALDeliveryEvidence, 'relayRejection' | 'failure' | 'carrierFallback' | 'durabilityDowngrade'> {
    readonly handleId: string;
    readonly state: ALDeliveryState;
    readonly submitted: boolean;
    readonly attempts: number;
    /** The outcome of every settled attempt in attempt order, a refused or unroutable admission leg included. */
    readonly attemptOutcomes: readonly ALDeliveryAttemptOutcome[];
    /** The carrier of every settled attempt, index-aligned with `attemptOutcomes`: a hand-over reads `rtc` then `ws` (D56). */
    readonly attemptCarriers: readonly ALDeliveryCarrier[];
    /** The reason of every refused admission row, in attempt order: a leg the fallback carrier took over. */
    readonly attemptRefusalReasons: readonly ALDeliveryRefusalReason[];
    readonly reason: string | undefined;
    /** A carrier refused admission because of its own rate limit or open circuit, not for want of a route. */
    readonly backpressured: boolean;
    /** The message reached a durable carrier queue, which is what a persistent admission promises. */
    readonly enqueued: boolean;
}

export interface BlackBoxRallarDeliveryHandleInput {
    readonly connection: string;
    readonly handleId: string;
}

export interface BlackBoxRallarDeliveryObserveInput extends BlackBoxRallarDeliveryHandleInput {
    readonly state: readonly ALDeliveryState[];
    readonly timeoutMs: number;
}

export interface BlackBoxRallarReplyWaitInput extends BlackBoxRallarDeliveryHandleInput {
    readonly timeoutMs: number;
}

/** A reply to the `index`-th arrival (1-based) of `typeId` among the last 16 the page received of that type. */
export interface BlackBoxRallarReplyInput {
    readonly connection: string;
    readonly typeId: string;
    readonly index: number;
    readonly payload: RallarMessagePayload;
    /** The reply's own handle, which `messages.observe` follows. */
    readonly handleId: string;
}

/** Who answered and under which correlation; what the reply carried stays in the page. */
export interface BlackBoxRallarReplyIdentity {
    readonly msgId: string;
    readonly replyToMsgId: string;
    readonly corrId: string;
    readonly senderId: string;
    readonly typeId: string;
    readonly traceId: string;
}

/** The request's lifecycle state and correlation when the wait ended, and for `replied` the reply's identity. */
export type BlackBoxRallarReplyWaitDiagnostics =
    | Readonly<{
        handleId: string;
        status: 'replied';
        state: ALDeliveryState;
        corrId: string;
        reply: BlackBoxRallarReplyIdentity;
    }>
    | Readonly<{
        handleId: string;
        status: Exclude<RallarMessageReplyOutcome<RallarMessagePayload>['status'], 'replied'>;
        state: ALDeliveryState;
        corrId: string;
    }>;

export interface BlackBoxRallarReplyDiagnostics {
    readonly handleId: string;
    readonly msgId: string;
    readonly replyToMsgId: string;
    readonly traceId: string;
    readonly corrId: string;
}

export interface BlackBoxRallarStorageCountersInput {
    readonly reset: boolean;
}

/** A scripted RTC rewrite as the recipe names it; the page resolves a forged principal when it injects the fault. */
export interface BlackBoxRallarRewriteFault {
    readonly faultId: string;
    readonly carrier: 'rtc';
    readonly match: TransportFaultMatch;
    readonly rewrite: AlmFaultRewrite;
    readonly remaining: ScriptedTransportFault['remaining'];
}

/** An action on the page's own product socket; it matches no frame, so it names no match and no count. */
export interface BlackBoxRallarProductSocketFault {
    readonly faultId: string;
    readonly carrier: 'product-socket';
    readonly action: BlackBoxProductSocketAction;
}

export interface BlackBoxRallarCloseDiagnostics {
    readonly status: 'closed';
    readonly connection?: string;
    readonly actor?: string;
    readonly transport?: BlackBoxRallarTransport;
    readonly roomId?: string;
    readonly roomRef?: BlackBoxRallarRoomRef;
    readonly scope?: BlackBoxRallarScope;
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly unsubscribed: number;
    readonly leftRoom: boolean;
    readonly logout: boolean;
    readonly disconnected: boolean;
    readonly cleanupErrors: readonly BlackBoxRallarSerializedError[];
}

export interface BlackBoxRallarHealthDiagnostics {
    readonly document: BlackBoxRallarDocumentFacts;
    readonly connected: boolean;
    readonly status: RallarConnectStatus;
    readonly wsStatus: RallarWsStatus;
    readonly rtcStatus: RallarRtcStatus;
    readonly connection?: string;
    readonly actor?: string;
    readonly transport?: BlackBoxRallarTransport;
    readonly roomId?: string;
    readonly roomRef?: BlackBoxRallarRoomRef;
    readonly scope?: BlackBoxRallarScope;
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly session?: AuthSession;
    readonly health: readonly RallarRealtimeLaneHealth[];
    readonly rtcDiagnostics?: RallarRtcDiagnostics;
    readonly rtcDiagnosticsError?: BlackBoxRallarSerializedError;
    readonly crdt?: BlackBoxRallarCrdtRuntimeSummary;
    readonly director?: BlackBoxRallarDirectorRelaySummary;
    readonly formation?: BlackBoxRallarFormationSummary;
}

export interface BlackBoxRallarHealthInput {
    readonly includeRtcDiagnostics?: boolean;
    /** Absent reads every known peer; an empty list reads only the summary counters, with no per-peer stats. */
    readonly rtcDiagnosticsPeerIds?: readonly string[];
}

export interface BlackBoxRallarCrdtScopeInput extends BlackBoxRallarScope {
    readonly kind?: 'app' | 'principal' | 'room' | 'custom';
    readonly principalId?: string;
    readonly customScope?: string;
}

export interface BlackBoxRallarCrdtConnectionInput extends Partial<Omit<BlackBoxRallarConfig, 'scope'>> {
    readonly scope?: BlackBoxRallarCrdtScopeInput;
    readonly roomId?: string;
    readonly sessionId?: string;
    readonly crdtTransport?: RallarCrdtTransportStrategy;
}

export interface BlackBoxRallarCrdtOpenInput {
    readonly handle?: string;
    readonly name: string;
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly documentId?: string;
    readonly documentType?: string;
    readonly scope?: BlackBoxRallarCrdtScopeInput;
    readonly roomRef?: BlackBoxRallarRoomRef;
    readonly principalId?: string;
    readonly customScope?: string;
    readonly transport?: RallarCrdtTransportStrategy;
    readonly persist?: boolean;
    readonly tabSync?: boolean;
    readonly initialValue?: RallarCrdtJsonValue;
    readonly policies?: readonly RallarCrdtDocumentTypePolicy[];
    readonly validation?: RallarCrdtValidationOptions;
    readonly encryption?: Omit<RallarCrdtEncryptionKeyring, 'now' | 'randomBytes'>;
    readonly durableCatchUp?: false | 'http';
    readonly apiBaseUrl?: string;
    readonly actor?: string;
    readonly sessionId?: string;
    readonly username?: string;
    readonly password?: string;
    readonly displayName?: string;
    readonly register?: boolean | 'if-needed';
    readonly timeoutMs?: number;
    readonly roomId?: string;
    readonly rallar?: BlackBoxRallarCrdtConnectionInput;
}

export interface BlackBoxRallarCrdtHandleInput {
    readonly handle: string;
    readonly timeoutMs?: number;
}

export interface BlackBoxRallarCrdtApplyInput extends BlackBoxRallarCrdtHandleInput {
    readonly batch: RallarCrdtOperationBatch;
}

export interface BlackBoxRallarCrdtSyncInput extends BlackBoxRallarCrdtHandleInput {
    readonly reason?: string;
    readonly transport?: RallarCrdtTransportStrategy;
}

export type BlackBoxRallarCrdtWaitOperator = 'equals' | 'notEquals' | 'contains' | 'exists' | 'gte' | 'lte';

export interface BlackBoxRallarCrdtWaitCondition {
    readonly source: 'value' | 'health';
    readonly path?: string;
    readonly operator: BlackBoxRallarCrdtWaitOperator;
    readonly expected?: RallarCrdtJsonValue;
}

export interface BlackBoxRallarCrdtWaitInput extends BlackBoxRallarCrdtHandleInput {
    readonly intervalMs?: number;
    readonly stableForMs?: number;
    readonly sync?:
        | false
        | RallarCrdtSyncOptions;
    readonly conditions: readonly BlackBoxRallarCrdtWaitCondition[];
}

export interface BlackBoxRallarCrdtUndoRedoInput extends BlackBoxRallarCrdtHandleInput {
    readonly targetOperationGroupId: string;
    readonly operations: readonly RallarCrdtOperation[];
    readonly operationGroupId?: string;
}

export interface BlackBoxRallarCrdtRuntimeSummary {
    readonly handles: readonly string[];
    readonly documents: readonly BlackBoxRallarCrdtDocumentSummary[];
}

export interface BlackBoxRallarCrdtCommandDiagnostics {
    readonly rtcCapture: RtcSignalingDiagnostics.Readout<RtcSignalingDiagnostics.CaptureReceipt>;
    readonly status:
        | 'opened'
        | 'applied'
        | 'read'
        | 'synced'
        | 'health'
        | 'wait_matched'
        | 'undone'
        | 'redone'
        | 'closed'
        | 'destroyed';
    readonly handle: string;
    readonly ref?: RallarCrdtDocumentRef;
    readonly transportStrategy?: RallarCrdtTransportStrategy;
    readonly updateId?: string;
    readonly value?: RallarCrdtJsonValue;
    readonly result?: RallarCrdtSyncResult | BlackBoxRallarCrdtWaitMatch;
    readonly health?: RallarCrdtDocumentHealth;
    readonly pendingUpdateCount?: number;
    readonly failedPendingUpdateCount?: number;
    readonly dependencyBlockedUpdateCount?: number;
    readonly attempts?: number;
    readonly waitedMs?: number;
    readonly stableForMs?: number;
    readonly conditions?: readonly BlackBoxRallarCrdtWaitCondition[];
    readonly lastSyncResult?: RallarCrdtSyncResult;
}

export interface BlackBoxRallarCrdtRuntime {
    open(input: unknown): Promise<BlackBoxRallarCrdtCommandDiagnostics>;
    apply(input: unknown): Promise<BlackBoxRallarCrdtCommandDiagnostics>;
    read(input: unknown): Promise<BlackBoxRallarCrdtCommandDiagnostics>;
    sync(input: unknown): Promise<BlackBoxRallarCrdtCommandDiagnostics>;
    health(input: unknown): Promise<BlackBoxRallarCrdtCommandDiagnostics>;
    wait(input: unknown): Promise<BlackBoxRallarCrdtCommandDiagnostics>;
    undo(input: unknown): Promise<BlackBoxRallarCrdtCommandDiagnostics>;
    redo(input: unknown): Promise<BlackBoxRallarCrdtCommandDiagnostics>;
    close(input: unknown): Promise<BlackBoxRallarCrdtCommandDiagnostics>;
    destroy(input: unknown): Promise<BlackBoxRallarCrdtCommandDiagnostics>;
}

export interface BlackBoxRallarDirectorRoomInput {
    readonly roomId?: string;
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly scope?: BlackBoxRallarScope;
    readonly roomRef?: BlackBoxRallarRoomRef;
    readonly timeoutMs?: number;
}

export interface BlackBoxRallarDirectorAppointInput extends BlackBoxRallarDirectorRoomInput {
    readonly heartbeatTtlMs?: number;
}

export interface BlackBoxRallarDirectorStatusInput extends BlackBoxRallarDirectorRoomInput {
    /** `true` re-reads the room over REST first; `when-absent` only while the page holds no snapshot of the room. */
    readonly refresh?: boolean | 'when-absent';
    readonly now?: number;
}

export interface BlackBoxRallarDirectorRelayStartInput extends BlackBoxRallarDirectorRoomInput {
    readonly handle: string;
    readonly topicId?: string;
    readonly intentTypeId: string;
    readonly outputTypeId: string;
    readonly heartbeatTypeId?: string;
    readonly snapshotTypeId?: string;
    readonly syncRequestTypeId?: string;
    readonly heartbeatIntervalMs?: number;
    readonly snapshotIntervalMs?: number;
    readonly snapshot?: unknown;
}

export interface BlackBoxRallarDirectorHandleInput {
    readonly handle: string;
    readonly timeoutMs?: number;
}

export interface BlackBoxRallarDirectorIntentInput extends BlackBoxRallarDirectorHandleInput {
    readonly intent: unknown;
}

export interface BlackBoxRallarDirectorSyncRequestInput extends BlackBoxRallarDirectorHandleInput {
    readonly payload?: unknown;
}

export interface BlackBoxRallarDirectorOutputRecord {
    readonly kind: 'black-box-director-output';
    readonly intentId: string;
    readonly sequence: number;
    readonly senderId: string;
    readonly directorSessionId?: string;
    readonly directorPrincipalId?: string;
    readonly epoch?: number;
    readonly receivedAtEpochMs: number;
    readonly payload: unknown;
}

export interface BlackBoxRallarDirectorRelaySummary {
    readonly handles: readonly string[];
    readonly relays: readonly BlackBoxRallarDirectorRelayStatus[];
}

export interface BlackBoxRallarDirectorCommandDiagnostics {
    readonly status:
        | 'appointed'
        | 'resigned'
        | 'status'
        | 'relay_started'
        | 'intent_sent'
        | 'sync_requested'
        | 'relay_stopped';
    readonly handle?: string;
    readonly roomId?: string;
    readonly roomRef?: BlackBoxRallarRoomRef;
    readonly role?: RallarDirectorStatus['role'];
    readonly state?: RallarDirectorStatus['state'];
    readonly isDirector?: boolean;
    readonly isFresh?: boolean;
    readonly appointment?: RallarDirectorStatus['appointment'];
    readonly directorStatus?: RallarDirectorStatus;
    readonly relay?: BlackBoxRallarDirectorRelayDescription;
    readonly sendResult?: RallarDirectorRelaySendResult;
    readonly acceptedIntentCount?: number;
    readonly outputCount?: number;
    readonly snapshotCount?: number;
    readonly syncRequestCount?: number;
}

export interface BlackBoxRallarDirectorRuntime {
    appoint(input: unknown): Promise<BlackBoxRallarDirectorCommandDiagnostics>;
    resign(input: unknown): Promise<BlackBoxRallarDirectorCommandDiagnostics>;
    status(input: unknown): Promise<BlackBoxRallarDirectorCommandDiagnostics>;
    relayStart(
        input: unknown
    ): Promise<BlackBoxRallarDirectorCommandDiagnostics>;
    intent(input: unknown): Promise<BlackBoxRallarDirectorCommandDiagnostics>;
    syncRequest(
        input: unknown
    ): Promise<BlackBoxRallarDirectorCommandDiagnostics>;
    relayStop(input: unknown): Promise<BlackBoxRallarDirectorCommandDiagnostics>;
}

export interface BlackBoxRallarCrdtWaitMatch {
    readonly matched: true;
    readonly matchedAtEpochMs: number;
}

export interface BlackBoxRallarDirectorRelayDescription {
    readonly handle: string;
    readonly topicId: string | undefined;
    readonly intentTypeId: string;
    readonly outputTypeId: string;
    readonly heartbeatTypeId: string | undefined;
    readonly snapshotTypeId: string | undefined;
    readonly syncRequestTypeId: string | undefined;
}

export interface BlackBoxRallarCrdtDocumentSummary {
    readonly handle: string;
    readonly ref: RallarCrdtDocumentRef;
    readonly health: RallarCrdtDocumentHealth;
}

export interface BlackBoxRallarDirectorRelayStatus {
    handle: string;
    roomId?: string;
    topicId?: string;
    intentTypeId: string;
    outputTypeId: string;
    acceptedIntentCount: number;
    outputCount: number;
    snapshotCount: number;
    syncRequestCount: number;
    status: RallarDirectorStatus;
}

export interface BlackBoxRallarFormationRoomInput {
    readonly roomRef: GroupRef;
    readonly timeoutMs: number;
}

export type BlackBoxRallarFormationCommandInput =
    | Readonly<{ command: 'connect'; layout?: GroupLayoutIdentity; }>
    | Readonly<{ command: 'reconfigure'; landing?: GroupTopologyReconfigureLanding; }>
    | Readonly<{ command: 'plan' | 'activate' | 'pause' | 'resume' | 'reset' | 'start'; }>;

export interface BlackBoxRallarFormationCommandRequest extends BlackBoxRallarFormationRoomInput {
    readonly input: BlackBoxRallarFormationCommandInput;
    readonly reason?: string;
}

/**
 * `RallarRoomFormationStatus` without its `snapshot`, carrying the causal revision and the active
 * session count lifted out of it and the six fields of the room's transport status the pins read.
 * The status declares its absent-capable fields as required-with-`undefined`, so this record is
 * built field by field: a spread would carry explicit `undefined` keys that a recipe's `exists`
 * operator then sees.
 */
export interface BlackBoxRallarFormationSummary {
    readonly roomRef: GroupRef;
    readonly stage: GroupLifecycleState;
    readonly formationEpoch: number;
    readonly formationAttemptCount: number;
    readonly lastFormationOutcome?: GroupFormationOutcome;
    readonly causalRevision: GroupStateCausalRevision;
    readonly activeSessionCount: number;
    readonly transportState: GroupTransportState;
    readonly dialing: GroupDialLayoutRoles;
    readonly memberPolicy: GroupMemberPolicy;
    readonly accepted?: RallarRoomLayout;
    readonly planned?: RallarRoomLayout;
    readonly condition?: GroupActivationCondition;
    readonly coverageRate?: number;
    readonly room: BlackBoxRallarFormationRoomStatus;
}

/** The room transport status projected to what a pin may assert on. */
export type BlackBoxRallarFormationRoomStatus =
    & Pick<
        RallarRtcRoomTransportStatus,
        'state' | 'desiredPeerIds' | 'readyPeerIds' | 'activePeerIds' | 'failedPeerIds'
    >
    & {
        readonly acceptedLayoutIdentity?: GroupLayoutIdentity;
    };

export interface BlackBoxRallarFormationCommandDiagnostics {
    readonly receipt: GroupSnapshot;
    readonly formation: BlackBoxRallarFormationSummary;
}

export interface BlackBoxRallarFormationReadinessDiagnostics {
    /** A planned slot with the exact accepted identity is already settled, not a pending replacement. */
    readonly hasPendingLayout: boolean;
    readonly readyAtEpochMs: number;
    readonly formation: BlackBoxRallarFormationSummary;
    /**
     * The page's clock when it first held the reported accepted layout at the reported group revision; absent when
     * no layout is accepted.
     */
    readonly acceptedHeldSinceEpochMs?: number;
    /** Elapsed on this page at this readiness observation; absent when no layout is accepted. */
    readonly acceptedHeldForMs?: number;
    readonly heldReshape: BlackBoxRallarFormationHeldReshape;
}

/**
 * What a readiness observation knows of a reshape the server's gate holds for the room. Only `none` says the room
 * owes nothing: the view states no held reshape and the server's accepted layout is its planned one. `layout-stale`
 * says the view states no hold but the server has planned past its accepted layout. Only a read of the formation
 * view at this observation produces either. `held` repeats the last read until its gate opens.
 */
export type BlackBoxRallarFormationHeldReshape =
    | Readonly<{ reading: 'not-read'; because: 'layout-not-settled'; }>
    | Readonly<{ reading: 'not-read'; because: 'view-read-failed'; message: string; }>
    | Readonly<{ reading: 'none'; readAtEpochMs: number; }>
    | Readonly<{ reading: 'layout-stale'; readAtEpochMs: number; }>
    | Readonly<{
        reading: 'held';
        readAtEpochMs: number;
        wantedReasons: readonly HeldTopologyReshapeReason[];
        opensAtEpochMs: number;
    }>;

export interface BlackBoxRallarFormationRuntime {
    command(
        request: BlackBoxRallarFormationCommandRequest
    ): Promise<BlackBoxRallarFormationCommandDiagnostics>;
    readiness(
        room: BlackBoxRallarFormationRoomInput
    ): Promise<BlackBoxRallarFormationReadinessDiagnostics>;
}
