import type { WaitForLayout } from '@shared-test/rallar-bb-test/barrier/wait-for-layout.ts';
import type { RallarBlackBoxTestAlmUsage } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import type { RallarBlackBoxRtcPaths } from '@shared-test/rallar-bb-test/runtime/runtime-stats-contracts.ts';
import type { RallarMessagePayload } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarOperationOptions } from '@shared-web/browser/rallar-operation-options.ts';
import type { RallarRoomTransportStatus } from '@shared-web/browser/rallar-rtc-facade.ts';
import type { ALAckMode } from '@shared/al-contracts/al-contract.ts';
import type { ALNackPayload } from '@shared/al-contracts/al-control.ts';
import type { ALCongestionCounters } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundLinkEstimates } from '@shared/alm/outbound/link-estimate/al-outbound-link-estimates.ts';
import type { IndexedDbOperationCounts } from '@shared/persistence/indexed-db-operation-observer.ts';
import type { TransportFaultActedCounts } from '@shared/transport-faults/to-transport-fault-acted-counts.ts';

import type {
    BlackBoxRallarAuthenticateDiagnostics,
    BlackBoxRallarCloseDiagnostics,
    BlackBoxRallarConnectDiagnostics,
    BlackBoxRallarConnectionConfig,
    BlackBoxRallarControlSubmitDiagnostics,
    BlackBoxRallarCrdtRuntime,
    BlackBoxRallarDeliveryObservation,
    BlackBoxRallarDirectorRuntime,
    BlackBoxRallarFormationRuntime,
    BlackBoxRallarHealthDiagnostics,
    BlackBoxRallarHealthInput,
    BlackBoxRallarMessageCallRefusalDiagnostics,
    BlackBoxRallarMessageReplayDiagnostics,
    BlackBoxRallarMessageSendDiagnostics,
    BlackBoxRallarReplyDiagnostics,
    BlackBoxRallarReplyWaitDiagnostics,
    BlackBoxRallarSendDiagnostics,
    BlackBoxRallarSendInput,
    BlackBoxRallarWsSendDiagnostics
} from './black-box-rallar-operation-contracts.ts';
import type { BlackBoxRallarRoomLeaveDiagnostics } from './connection/black-box-rallar-room-leave.ts';
import type { BlackBoxRallarTopicSubscriptions } from './messaging/black-box-rallar-topic-subscriptions.ts';

export interface BlackBoxRallarRoomRefreshOptions {
    /** `when-absent`: a room snapshot already in the store is kept current by state sync, so nothing is read. */
    readonly refresh: 'always' | 'when-absent';
    readonly signal?: AbortSignal;
    readonly timeoutMs: number;
}

export interface BlackBoxRallarRoomWaitOptions {
    readonly connect: boolean;
    readonly minReadyPeers: number;
    readonly signal?: AbortSignal;
    readonly timeoutMs: number;
}

/** The payload is resolved while decoding: the named payload or data, otherwise the whole send. */
export interface BlackBoxRallarWsSendInput
    extends Pick<RallarOperationOptions, 'rtcCaptureMode' | 'rtcCaptureContext'> {
    readonly payload: RallarMessagePayload;
    readonly scope?: 'room' | 'world';
    readonly roomId?: string;
    readonly groupId?: string;
    readonly roomRef?: BlackBoxRallarSendInput['roomRef'];
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly typeId?: string;
    readonly topicId?: string;
    readonly topic?: string;
    readonly kind?: string;
    readonly contextId?: string;
    readonly resourceId?: string;
    readonly minSnapshotVersion?: number;
    readonly exceptPeerIds?: readonly string[];
    readonly ttlHops?: number;
    readonly ttlMs?: number;
    readonly reliability?: BlackBoxRallarSendInput['reliability'];
    readonly ack?: ALAckMode;
    readonly ownership?: BlackBoxRallarSendInput['ownership'];
}

export interface BlackBoxRallarRuntime {
    authenticate(
        config: BlackBoxRallarConnectionConfig
    ): Promise<BlackBoxRallarAuthenticateDiagnostics>;
    connect(
        config: BlackBoxRallarConnectionConfig
    ): Promise<BlackBoxRallarConnectDiagnostics>;
    /** A command deadline bounds typed admission and any requested realtime room wait. */
    send(
        input: unknown,
        deadlineEpochMs?: number,
        signal?: AbortSignal,
        waitForLayout?: WaitForLayout
    ): Promise<BlackBoxRallarSendDiagnostics>;
    sendWs(
        input: unknown,
        capture?: Pick<RallarOperationOptions, 'rtcCaptureMode' | 'rtcCaptureContext'>
    ): Promise<BlackBoxRallarWsSendDiagnostics>;
    sendMessage(
        input: unknown
    ): Promise<
        | BlackBoxRallarMessageSendDiagnostics
        | BlackBoxRallarMessageCallRefusalDiagnostics
        | BlackBoxRallarMessageReplayDiagnostics
    >;
    observeDelivery(input: unknown): Promise<BlackBoxRallarDeliveryObservation>;
    cancelDelivery(input: unknown): Promise<BlackBoxRallarDeliveryObservation>;
    readReceipts(input: unknown): Promise<BlackBoxRallarDeliveryObservation>;
    awaitReply(input: unknown): Promise<BlackBoxRallarReplyWaitDiagnostics>;
    reply(input: unknown): Promise<BlackBoxRallarReplyDiagnostics>;
    submitControl(input: unknown): Promise<BlackBoxRallarControlSubmitDiagnostics>;
    subscribeTopic(input: unknown): Promise<BlackBoxRallarTopicSubscriptions.Diagnostics>;
    unsubscribeTopic(input: unknown): Promise<BlackBoxRallarTopicSubscriptions.Diagnostics>;
    readTopicSubscriptions(input: unknown): Promise<BlackBoxRallarTopicSubscriptions.Readout>;
    /** What the named transport fault has acted on so far; `null` for a storage or product-socket fault. */
    injectFault(input: unknown): Promise<TransportFaultActedCounts | null>;
    readStorageCounters(input: unknown): Promise<IndexedDbOperationCounts>;
    /**
     * The facade's `rallar.messages.readUsage()` beside the ordering snapshots the page's inbound stores state they
     * hold; `undefined` until the facade's connect completes.
     */
    readAlmUsage(): Promise<RallarBlackBoxTestAlmUsage | undefined>;
    /** The congestion decisions the page counted since its last `close`; `undefined` until the facade's connect completes. */
    readCongestionCounters(): Promise<ALCongestionCounters | undefined>;
    /** How the page reaches each RTC peer it knows, without any address; `undefined` until the facade's connect completes. */
    readRtcPaths(): Promise<RallarBlackBoxRtcPaths | undefined>;
    /** The facade's `rallar.messages.readLinkEstimateDiagnostics()`; `undefined` while the facade is not connected. */
    readLinkEstimates(): Promise<ALOutboundLinkEstimates.Figures | undefined>;
    refreshRoom(options: BlackBoxRallarRoomRefreshOptions): Promise<void>;
    /** `rooms.leave`: the page leaves the room its connection names through its own `rallar.rooms.leave`. */
    leaveRoom(): Promise<BlackBoxRallarRoomLeaveDiagnostics>;
    /**
     * The rejoin's `resume`, for a caller outside the page whose recipe is still running: the page tries at once, also
     * after it gave up. It resolves once asked, not once back; `rallar.browser.rejoin.*` states what follows. It
     * rejects when the page holds no connect that states `rallar.rejoin: 'after-suspension'`.
     */
    resumeConnection(): Promise<void>;
    waitForRoom(
        options: BlackBoxRallarRoomWaitOptions
    ): Promise<RallarRoomTransportStatus>;
    readRtcMessageNacks(messageId: string): Promise<readonly ALNackPayload[]>;
    readonly crdt: BlackBoxRallarCrdtRuntime;
    readonly director: BlackBoxRallarDirectorRuntime;
    readonly formation: BlackBoxRallarFormationRuntime;
    close(): Promise<BlackBoxRallarCloseDiagnostics>;
    health(
        input?: BlackBoxRallarHealthInput
    ): Promise<BlackBoxRallarHealthDiagnostics>;
}
