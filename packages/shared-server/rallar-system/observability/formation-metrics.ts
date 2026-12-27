import type {
    ALOutboundRuntimeDiagnosticsEvent,
    ALOutboundRuntimeDiagnosticsSink
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import {
    GROUP_FORMATION_MUTATION_OUTCOMES,
    type GroupFormationMutationOutcome,
    type GroupFormationOperationKind,
    type RallarGroupFormationMetrics
} from '@shared/rtc/group-formation-metrics.ts';
import type {
    WsDeliveryDiagnosticsEvent,
    WsDeliveryDiagnosticsSink
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { isGroupLifecycleTransitionOperationName } from '../group-state/mutation/group-mutation-contracts.ts';
import { APP_OUTBOX_RTC_TOPOLOGY_TOPIC } from '../topology/mutation/rtc-topology-outbox-entry.ts';

export interface GroupFormationGroupMutationEvent {
    readonly operation: string;
    readonly outcome: GroupFormationMutationOutcome;
}

export type GroupFormationGroupMutationSink = (event: GroupFormationGroupMutationEvent) => void;

export interface GroupFormationPresenceSummaryEvent {
    readonly downstreamTopicIds: readonly string[];
}

export type GroupFormationPresenceSummarySink = (event: GroupFormationPresenceSummaryEvent) => void;

export interface GroupFormationRttMutationEvent {
    readonly topologyEffectCount: number;
}

export type GroupFormationRttMutationSink = (event: GroupFormationRttMutationEvent) => void;

export interface RallarGroupFormationMetricsRecorder {
    readonly groupMutation: GroupFormationGroupMutationSink;
    readonly presenceSummary: GroupFormationPresenceSummarySink;
    readonly rttMutation: GroupFormationRttMutationSink;
    readonly wsDelivery: WsDeliveryDiagnosticsSink;
    readonly wsFrameSent: (frame: JsonWebSocketServer.SentFrame) => void;
    /** The server's outbound work owner reports every batch here; a silent owner hides a stuck outbox. */
    readonly outboundWork: ALOutboundRuntimeDiagnosticsSink;
    readonly topologyOutboxWritten: () => void;
    readonly readMetrics: () => RallarGroupFormationMetrics;
    readonly resetMetrics: () => void;
}

// Keeps the by-topic dimension bounded even if a caller sends unexpected topic ids.
const MAX_TRACKED_TOPIC_COUNT = 50;
const TOPIC_OVERFLOW_KEY = 'untracked-topic-overflow';

interface MutableOutcomeCounts {
    write: number;
    noOp: number;
    rejected: number;
}

interface MutableWsLiveResendCounts {
    republished: number;
    recipientsResent: number;
    failed: number;
    heldPasses: number;
    lateResends: number;
    droppedAtDeadline: number;
    notScheduled: {
        full: number;
        ownerFull: number;
        referenceTooLong: number;
        memberIdTooLong: number;
        failed: number;
    };
}

interface MutableGroupFormationMetrics {
    groupMutationCount: Record<GroupFormationOperationKind, MutableOutcomeCounts>;
    presenceSummaryExpansionCount: number;
    presenceSummaryWsRowCount: { event: number; snapshot: number; directory: number; };
    presenceSummaryTopologyEntryCount: number;
    topologyRecomputeTriggeredCount: number;
    wsOutboxSendCountByTopicId: Record<string, number>;
    wsOutboxRecipientCountByTopicId: Record<string, number>;
    wsEgressBytesByTopicId: Record<string, number>;
    wsOutboundRejectedWorkCount: number;
    wsOutboxNoLocalRecipientCount: number;
    wsRoomPublicationNoRecipientCount: number;
    wsUnicastRefusedLeaseLapsedCount: number;
    rttAcceptedWriteCount: number;
    rttTopologyEffectCount: number;
    wsLiveResend: MutableWsLiveResendCounts;
}

type WsLiveResendDiagnosticsEvent = Extract<WsDeliveryDiagnosticsEvent, { kind: 'live-resend'; }>;

export function emptyGroupFormationMetrics(): RallarGroupFormationMetrics {
    return createMutableGroupFormationMetrics();
}

export function toGroupFormationOperationKind(operation: string): GroupFormationOperationKind {
    switch (operation) {
        case 'joinGroup':
        case 'acceptGroupInvite':
            return 'join';
        case 'connectPresence':
            return 'presenceConnect';
        case 'heartbeatPresence':
            return 'heartbeat';
        case 'disconnectPresence':
            return 'disconnect';
        case 'upsertMember':
        case 'removeGroupMember':
        case 'banGroupMember':
        case 'unbanGroupMember':
        case 'setGroupMemberRole':
        case 'transferGroupOwnership':
        case 'grantGroupPublication':
        case 'revokeGroupPublication':
            return 'membership';
        case 'updateGroupActivationStatus':
            return 'activationStatus';
        default:
            // The transport valve lands in `other` with everything else: it
            // writes `transportState` alone and is no stage transition
            // (product decision 25).
            return isGroupLifecycleTransitionOperationName(operation) ? 'stageTransition' : 'other';
    }
}

export function createGroupFormationMetricsRecorder(): RallarGroupFormationMetricsRecorder {
    let metrics = createMutableGroupFormationMetrics();

    return {
        groupMutation: (event) => recordWithoutFailing(() => recordGroupMutation(metrics, event)),
        presenceSummary: (event) => recordWithoutFailing(() => recordPresenceSummary(metrics, event)),
        rttMutation: (event) => recordWithoutFailing(() => recordRttMutation(metrics, event)),
        wsDelivery: (event) => recordWithoutFailing(() => recordWsDelivery(metrics, event)),
        wsFrameSent: (frame) => incrementByTopic(metrics.wsEgressBytesByTopicId, frame.topicId, frame.byteLength),
        outboundWork: (event) => recordWithoutFailing(() => recordOutboundWork(metrics, event)),
        topologyOutboxWritten: () => {
            metrics.topologyRecomputeTriggeredCount += 1;
        },
        readMetrics: () => structuredClone(metrics),
        resetMetrics: () => {
            metrics = createMutableGroupFormationMetrics();
        }
    };
}

function createMutableGroupFormationMetrics(): MutableGroupFormationMetrics {
    return {
        groupMutationCount: {
            join: createEmptyOutcomeCounts(),
            presenceConnect: createEmptyOutcomeCounts(),
            heartbeat: createEmptyOutcomeCounts(),
            disconnect: createEmptyOutcomeCounts(),
            membership: createEmptyOutcomeCounts(),
            stageTransition: createEmptyOutcomeCounts(),
            activationStatus: createEmptyOutcomeCounts(),
            other: createEmptyOutcomeCounts()
        },
        presenceSummaryExpansionCount: 0,
        presenceSummaryWsRowCount: { event: 0, snapshot: 0, directory: 0 },
        presenceSummaryTopologyEntryCount: 0,
        topologyRecomputeTriggeredCount: 0,
        wsOutboxSendCountByTopicId: {},
        wsOutboxRecipientCountByTopicId: {},
        wsEgressBytesByTopicId: {},
        wsOutboundRejectedWorkCount: 0,
        wsOutboxNoLocalRecipientCount: 0,
        wsRoomPublicationNoRecipientCount: 0,
        wsUnicastRefusedLeaseLapsedCount: 0,
        rttAcceptedWriteCount: 0,
        rttTopologyEffectCount: 0,
        wsLiveResend: {
            republished: 0,
            recipientsResent: 0,
            failed: 0,
            heldPasses: 0,
            lateResends: 0,
            droppedAtDeadline: 0,
            notScheduled: { full: 0, ownerFull: 0, referenceTooLong: 0, memberIdTooLong: 0, failed: 0 }
        }
    };
}

function createEmptyOutcomeCounts(): MutableOutcomeCounts {
    return { write: 0, noOp: 0, rejected: 0 };
}

/** Every sink runs on its caller's mutation or delivery path, so a malformed event must never change that path. */
function recordWithoutFailing(record: () => void): void {
    try {
        record();
    }
    catch {
        // Recording must never affect the reporting caller's behavior.
    }
}

function recordGroupMutation(metrics: MutableGroupFormationMetrics, event: GroupFormationGroupMutationEvent): void {
    const kind = toGroupFormationOperationKind(event.operation);
    const outcome = isGroupFormationMutationOutcome(event.outcome) ? event.outcome : 'rejected';
    metrics.groupMutationCount[kind][outcome] += 1;
}

function recordPresenceSummary(
    metrics: MutableGroupFormationMetrics,
    event: GroupFormationPresenceSummaryEvent
): void {
    metrics.presenceSummaryExpansionCount += 1;
    for (const topicId of event.downstreamTopicIds) {
        if (topicId === AppTopics.groupStateEvent) {
            metrics.presenceSummaryWsRowCount.event += 1;
        }
        else if (topicId === AppTopics.groupStateSnapshot) {
            metrics.presenceSummaryWsRowCount.snapshot += 1;
        }
        else if (topicId === AppTopics.groupDirectorySnapshot) {
            metrics.presenceSummaryWsRowCount.directory += 1;
        }
        else if (topicId === APP_OUTBOX_RTC_TOPOLOGY_TOPIC) {
            metrics.presenceSummaryTopologyEntryCount += 1;
            metrics.topologyRecomputeTriggeredCount += 1;
        }
    }
}

function recordRttMutation(metrics: MutableGroupFormationMetrics, event: GroupFormationRttMutationEvent): void {
    metrics.rttAcceptedWriteCount += 1;
    if (isCountableAmount(event.topologyEffectCount)) {
        metrics.rttTopologyEffectCount += event.topologyEffectCount;
    }
}

function recordWsDelivery(metrics: MutableGroupFormationMetrics, event: WsDeliveryDiagnosticsEvent): void {
    switch (event.kind) {
        case 'live-send':
            incrementByTopic(metrics.wsOutboxSendCountByTopicId, event.topicId, 1);
            incrementByTopic(metrics.wsOutboxRecipientCountByTopicId, event.topicId, event.recipientCount);
            return;
        case 'outbox-send':
            incrementByTopic(metrics.wsOutboxSendCountByTopicId, event.topicId, 1);
            incrementByTopic(metrics.wsOutboxRecipientCountByTopicId, event.topicId, 1);
            return;
        case 'no-local-recipient':
            metrics.wsOutboxNoLocalRecipientCount += 1;
            return;
        case 'room-publication-no-recipient':
            metrics.wsRoomPublicationNoRecipientCount += 1;
            return;
        case 'unicast-refused-lease-lapsed':
            metrics.wsUnicastRefusedLeaseLapsedCount += 1;
            return;
        case 'live-resend':
            recordWsLiveResend(metrics.wsLiveResend, event);
            return;
    }
}

function recordWsLiveResend(liveResend: MutableWsLiveResendCounts, event: WsLiveResendDiagnosticsEvent): void {
    switch (event.outcome) {
        case 'republished':
            liveResend.republished += 1;
            if (isCountableAmount(event.recipientCount)) {
                liveResend.recipientsResent += event.recipientCount;
            }
            return;
        case 'failed':
            liveResend.failed += 1;
            return;
        case 'held-pass':
            liveResend.heldPasses += 1;
            return;
        case 'late-resend':
            liveResend.lateResends += 1;
            return;
        case 'dropped-at-deadline':
            liveResend.droppedAtDeadline += 1;
            return;
        case 'not-scheduled':
            recordWsLiveResendNotScheduled(liveResend.notScheduled, event.reason);
            return;
    }
}

function recordWsLiveResendNotScheduled(
    notScheduled: MutableWsLiveResendCounts['notScheduled'],
    reason: Extract<WsLiveResendDiagnosticsEvent, { outcome: 'not-scheduled'; }>['reason']
): void {
    switch (reason) {
        case 'full':
            notScheduled.full += 1;
            return;
        case 'owner-full':
            notScheduled.ownerFull += 1;
            return;
        case 'reference-too-long':
            notScheduled.referenceTooLong += 1;
            return;
        case 'member-id-too-long':
            notScheduled.memberIdTooLong += 1;
            return;
        case 'failed':
            notScheduled.failed += 1;
            return;
    }
}

function recordOutboundWork(metrics: MutableGroupFormationMetrics, event: ALOutboundRuntimeDiagnosticsEvent): void {
    // Only a drained batch's counts describe the rows it settled.
    if (event.kind === 'effect-drain' && event.end === 'drained') {
        metrics.wsOutboundRejectedWorkCount += event.rejectedCount;
    }
}

function isGroupFormationMutationOutcome(value: string): value is GroupFormationMutationOutcome {
    return (GROUP_FORMATION_MUTATION_OUTCOMES as readonly string[]).includes(value);
}

/** A count from another owner is added only when it is a positive safe integer. */
function isCountableAmount(amount: number): boolean {
    return Number.isSafeInteger(amount) && amount > 0;
}

function incrementByTopic(counts: Record<string, number>, topicId: string, amount: number): void {
    if (!isCountableAmount(amount)) {
        return;
    }
    const key = topicId in counts || Object.keys(counts).length < MAX_TRACKED_TOPIC_COUNT
        ? topicId
        : TOPIC_OVERFLOW_KEY;
    counts[key] = (counts[key] ?? 0) + amount;
}
