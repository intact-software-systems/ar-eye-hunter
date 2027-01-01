import type { BrowserALStorageAvailability } from '@shared-web/browser/al-runtime/browser-al-storage-availability.ts';
import type { RallarApiClientConfig } from '@shared-web/browser/api-client-config.ts';
import type { BrowserInboundOrderingCountersSink } from '@shared-web/browser/connection/browser-inbound-ordering-counters-sink.ts';
import type { BrowserOutboundCongestionEpisodesSink } from '@shared-web/browser/connection/browser-outbound-congestion-episodes-sink.ts';
import type { BrowserOwnWsConnectionGeneration } from '@shared-web/browser/connection/browser-own-ws-connection-generation.ts';
import type { BrowserOutboundLinkEstimatesSink } from '@shared-web/browser/connection/link-estimate/browser-outbound-link-estimates-sink.ts';
import type { RallarDiagnosticsPortsInput } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import type { RallarPeopleState } from '@shared-web/browser/people/rallar-people-contracts.ts';
import type {
    RallarOperationOptions,
    RallarOperationRetryPredicate
} from '@shared-web/browser/rallar-operation-options.ts';
import type { RallarSubscriptionScope } from '@shared-web/browser/rallar-shared-contracts.ts';
import type { RallarRoomState } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import type { RallarGroupPresencePolicy } from '@shared-web/browser/session/group-presence-policy.ts';
import type { ALPublicationStageLimits } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import type { EdgeDeliveryPolicy } from '@shared/alm/edge-delivery/edge-delivery-policy.ts';
import type { ALOrderedTrackRate } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type { ALOutboundRuntimeDiagnosticsSink } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { ALRuntimeStorage } from '@shared/alm/storage/al-runtime-storage.ts';
import type { ALVolatileSessionBudget } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { RoomSchedule } from '@shared/api/group-deadlines/room-schedule.ts';
import type {
    ApplicationId,
    GroupRef,
    WorkspaceId
} from '@shared/api/group-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import type { CommandsOrchestrator, CommandsOrchestratorPolicies } from '@shared/cache/CommandsOrchestrator.ts';
import type { WebRtcOverlayMulticastManager } from '@shared/multicast/web-rtc-overlay-multicast-manager.ts';
import type { GroupStateSnapshotChangeSink } from '@shared/repository/group-state-snapshot-change-sink.ts';
import type { RemoteClockDeadlineComparison } from '@shared/resilience/remote-clock.ts';
import type { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import type { RtcDataChannelLaneConfig, WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import type { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';
import type { WebRtcRxStreamerService } from '@shared/services/web-rtc-rx-streamer-service.ts';
import type { WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';
import type { BrowserServerClockSession } from './connection/server-clock/browser-server-clock-session.ts';

export type { RallarGroupPresencePolicy } from '@shared-web/browser/session/group-presence-policy.ts';

export type {
    RallarDiagnosticsPorts,
    RallarDiagnosticsPortsInput
} from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';

/** Controls the single active heartbeat for a connected browser session. */
export interface RallarSessionHeartbeat {
    readonly sessionId: string;
    readonly generationId: string;
    /** Captured opt-in room policy; absence selects the general-purpose timing. */
    readonly groupPresence?: RallarGroupPresencePolicy;
    stop(): void;
}

/** Connected browser transport resources exposed through the advanced facade. */
export interface RallarBrowserMiddleware {
    /** Factory-created browser storage; absent for middleware with supplier-owned resources. */
    readonly runtimeStorage?: ALRuntimeStorage;
    readonly qboxEngine: InboxOutboxEngine;
    readonly webSocketQueueBox: WsQueueBoxClientService;
    readonly webRtcConnectionService: WebRtcConnectionService;
    readonly rtcRxStreamer: WebRtcRxStreamerService;
    readonly webRtcGroupManager: WebRtcGroupManager;
    readonly webRtcOverlayMulticastManager: WebRtcOverlayMulticastManager;
    readonly heartbeat: RallarSessionHeartbeat;
    /** The generation of the socket that is open now, which a room presence connect names (D284). */
    readonly ownWsConnectionGeneration: BrowserOwnWsConnectionGeneration;
    readonly storageAvailability: BrowserALStorageAvailability;
    /**
     * The report of the session's volatile ledger, which both carriers' runtimes count against (D74); its admissions
     * stay the carriers' own, so no caller can count into the bound that refuses sends.
     */
    readonly volatileBudget: Pick<ALVolatileSessionBudget, 'readReport'>;
    /** The ordering positions both carriers' runtimes stated on this connect, by status (S4ii-R6). */
    readonly orderingCounters: Pick<BrowserInboundOrderingCountersSink, 'readReport'>;
    readonly congestionEpisodes: Pick<BrowserOutboundCongestionEpisodesSink, 'readReport'>;
    /** The connect's link estimates, measured from both carriers' settlements; no policy and no public read uses them. */
    readonly linkEstimates: Pick<BrowserOutboundLinkEstimatesSink, 'readReport'>;
    /** What the connect's publication stage holds at once (D477), read once when the connect began. */
    readonly publicationStageLimits: ALPublicationStageLimits;
    /** The sender reserves ordered sends against the same session ledger as the carriers. */
    readonly orderedTrackRate: Pick<ALOrderedTrackRate, 'beginOffer' | 'endOffer' | 'limits'>;
    /** The WS server's topic policy as `/api/config` advertised it when the connect began (A7). */
    readonly wsTopicPolicy: RallarServerWsTopicPolicy;
    /**
     * The connect's outbound diagnostics sink, which both carriers' runtimes report to; the dispatch reports its
     * hand-overs there (D186).
     */
    readonly outboundDiagnostics: ALOutboundRuntimeDiagnosticsSink;
    /** The connect's group-state diagnostics sink, which every hydration of its group cache states to. */
    readonly groupStateDiagnostics: GroupStateSnapshotChangeSink;
}

/** Authenticated browser connection returned by setup and connect operations. */
export interface ApiMiddleware {
    readonly serverTime: Pick<BrowserServerClockSession.Port, 'readWindow' | 'readWorkEpochMs'>;
    readonly session: AuthSession;
    readonly middleware: RallarBrowserMiddleware;
}

export type RallarConnectStatus = 'idle' | 'connecting' | 'connected';

export interface RallarDefaults {
    readonly applicationId?: ApplicationId;
    readonly workspaceId?: WorkspaceId;
    readonly room?: RallarRoomDefaults;
    readonly realtime?: RallarRealtimeDefaults;
    readonly rtc?: RallarRtcDefaults;
    readonly messages?: RallarMessageDefaults;
    readonly operations?: RallarOperationDefaults;
    readonly diagnosticsPorts?: RallarDiagnosticsPortsInput;
    readonly groupPresence?: RallarGroupPresencePolicy;
}

export interface RallarScopedOperationOptions extends RallarOperationOptions {
    readonly scope?: StateScope;
}

export interface RallarStartOptions extends RallarScopedOperationOptions {
    readonly restoreSession?: boolean;
    readonly connect?: boolean;
    readonly refreshRooms?: boolean;
    readonly refreshPeople?: boolean;
}

export interface RallarStartResult {
    readonly session?: AuthSession;
    readonly connected: boolean;
    readonly middleware?: ApiMiddleware;
    readonly roomState?: RallarRoomState;
    readonly peopleState?: RallarPeopleState;
}

export interface RallarSetupInput extends RallarApiClientConfig, RallarDefaults {
    readonly applicationId: ApplicationId;
    readonly start?: RallarStartOptions;
}

/** Maintained deployment bound between the sampled node and the deadline authority, in either direction. */
export interface RallarDeadlineAuthority {
    readonly maxAuthorityOffsetMs: number;
}

export interface RallarConnectionOperations {
    configure(config: RallarApiClientConfig): void;
    setDefaults(defaults?: RallarDefaults): void;
    defaults(): RallarDefaults | undefined;
    connect(options?: RallarScopedOperationOptions): Promise<ApiMiddleware>;
    disconnect(): Promise<void>;
    /** Earliest closing instant that guarantees the full duration under the live clock bounds.
     * Returns undefined without calibration. Invalid durations, offset bounds and unsafe epochs throw RangeError.
     */
    deadlineAfter(durationMs: number, authority?: RallarDeadlineAuthority): number | undefined;
    /** Compare an inclusive closing instant with the active server-time window. Invalid epochs and offset bounds throw RangeError. */
    compareDeadline(
        deadlineEpochMs: number,
        authority?: RallarDeadlineAuthority
    ): RemoteClockDeadlineComparison;
    /** Resolves a running schedule with calibrated time or a paused program from its stored checkpoint. */
    schedulePosition(schedule: RoomSchedule, authority?: RallarDeadlineAuthority): RoomSchedule.Position;
    rtcCapture(): RtcSignalingDiagnostics.CaptureReceipt | undefined;
    status(): RallarConnectStatus;
    isConnected(): boolean;
    session(): AuthSession | undefined;
    /**
     * The peer id the WS server answers as, learned from `/api/config`; undefined until connected, and when the server
     * names none (D57 as applied, R-S3c-i-6).
     */
    serverPeerId(): string | undefined;
    subscriptions(): RallarSubscriptionScope;
    flow<K, V>(policies?: CommandsOrchestratorPolicies<V>): CommandsOrchestrator<K, V>;
}

export interface RallarConnectionFacade extends RallarConnectionOperations {
    start(options?: RallarStartOptions): Promise<RallarStartResult>;
}

interface RallarRoomDefaults {
    readonly roomId?: string;
    readonly roomRef?: GroupRef;
}

interface RallarRealtimeDefaults {
    readonly laneId?: string;
    readonly openTimeoutMs?: number;
}

interface RallarRtcDefaults {
    readonly captureMode?: RtcSignalingDiagnostics.CaptureMode;
    readonly waitTimeoutMs?: number;
    readonly connectOnWait?: boolean;
    readonly dataChannelLanes?: readonly RtcDataChannelLaneConfig[];
    readonly maxPeerConnections?: number;
    /** Set, a receipted room send over RTC is delivered by its two ends, by these times; absent, by the relays' receipts. */
    readonly edgeDelivery?: EdgeDeliveryPolicy;
    readonly rttReportingDegreeLimit?: number;
    readonly bootstrapDegree?: number;
}

interface RallarMessageDefaults {
    readonly maxPayloadBytes?: number;
}

interface RallarOperationDefaults {
    readonly timeoutMs?: number;
    readonly maxAttempts?: number;
    readonly shouldRetry?: RallarOperationRetryPredicate;
}
