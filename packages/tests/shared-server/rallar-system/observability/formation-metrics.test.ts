import { describe, expect, it } from 'vitest';

import {
    GROUP_LIFECYCLE_TRANSITION_OPERATIONS,
    type GroupLifecycleTransitionOperation,
    type GroupMutationCommand
} from '@shared-server/rallar-system/group-state/mutation/group-mutation-contracts.ts';
import {
    createGroupFormationMetricsRecorder,
    emptyGroupFormationMetrics,
    toGroupFormationOperationKind
} from '@shared-server/rallar-system/observability/formation-metrics.ts';
import { APP_OUTBOX_RTC_TOPOLOGY_TOPIC } from '@shared-server/rallar-system/topology/mutation/rtc-topology-outbox-entry.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { GroupFormationWsLiveResendCounts } from '@shared/rtc/group-formation-metrics.ts';
import type { WsDeliveryDiagnosticsEvent } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';

/** Every operation the group inbox can report, so nothing reaches the reserved bucket by accident. */
const EVERY_GROUP_MUTATION_OPERATION: readonly GroupMutationCommand['operation'][] = [
    'updateGroupActivationStatus',
    ...GROUP_LIFECYCLE_TRANSITION_OPERATIONS,
    'createGroup',
    'updateGroup',
    'joinGroup',
    'acceptGroupInvite',
    'upsertMember',
    'removeGroupMember',
    'connectPresence',
    'heartbeatPresence',
    'disconnectPresence',
    'applyPlannedLayout',
    'pauseGroupTransport',
    'resumeGroupTransport'
];

/**
 * Every transition the table owns, keyed so the compiler refuses an eighth
 * without an expectation here.
 */
const STAGE_TRANSITION_OPERATIONS: Readonly<Record<GroupLifecycleTransitionOperation, 'stageTransition'>> = {
    activateGroup: 'stageTransition',
    reconfigureGroup: 'stageTransition',
    failGroupFormation: 'stageTransition',
    planGroupLayout: 'stageTransition',
    connectGroup: 'stageTransition',
    startGroupFormation: 'stageTransition',
    resetGroupFormation: 'stageTransition'
};

const NO_LIVE_RESEND = {
    republished: 0,
    recipientsResent: 0,
    failed: 0,
    heldPasses: 0,
    lateResends: 0,
    droppedAtDeadline: 0,
    notScheduled: { full: 0, ownerFull: 0, referenceTooLong: 0, memberIdTooLong: 0, failed: 0 }
} as const;

/** Each live-resend event the WS server reports, with the one counter it must move. */
const LIVE_RESEND_COUNTS: readonly (readonly [string, WsDeliveryDiagnosticsEvent, Partial<GroupFormationWsLiveResendCounts>])[] = [
    ['a failed tick', { kind: 'live-resend', outcome: 'failed' }, { failed: 1 }],
    ['a held pass', { kind: 'live-resend', outcome: 'held-pass' }, { heldPasses: 1 }],
    ['a late tick', { kind: 'live-resend', outcome: 'late-resend' }, { lateResends: 1 }],
    ['a deadline drop', { kind: 'live-resend', outcome: 'dropped-at-deadline' }, { droppedAtDeadline: 1 }],
    [
        'a send not scheduled for full',
        { kind: 'live-resend', outcome: 'not-scheduled', reason: 'full' },
        { notScheduled: { ...NO_LIVE_RESEND.notScheduled, full: 1 } }
    ],
    [
        'a send not scheduled for owner-full',
        { kind: 'live-resend', outcome: 'not-scheduled', reason: 'owner-full' },
        { notScheduled: { ...NO_LIVE_RESEND.notScheduled, ownerFull: 1 } }
    ],
    [
        'a send not scheduled for reference-too-long',
        { kind: 'live-resend', outcome: 'not-scheduled', reason: 'reference-too-long' },
        { notScheduled: { ...NO_LIVE_RESEND.notScheduled, referenceTooLong: 1 } }
    ],
    [
        'a send not scheduled for member-id-too-long',
        { kind: 'live-resend', outcome: 'not-scheduled', reason: 'member-id-too-long' },
        { notScheduled: { ...NO_LIVE_RESEND.notScheduled, memberIdTooLong: 1 } }
    ],
    [
        'a send not scheduled for failed',
        { kind: 'live-resend', outcome: 'not-scheduled', reason: 'failed' },
        { notScheduled: { ...NO_LIVE_RESEND.notScheduled, failed: 1 } }
    ]
];

describe('group formation metrics recorder', () => {
    it('maps group mutation operations onto formation operation kinds', () => {
        expect(toGroupFormationOperationKind('joinGroup')).toBe('join');
        expect(toGroupFormationOperationKind('acceptGroupInvite')).toBe('join');
        expect(toGroupFormationOperationKind('connectPresence')).toBe('presenceConnect');
        expect(toGroupFormationOperationKind('heartbeatPresence')).toBe('heartbeat');
        expect(toGroupFormationOperationKind('disconnectPresence')).toBe('disconnect');
        expect(toGroupFormationOperationKind('upsertMember')).toBe('membership');
        expect(toGroupFormationOperationKind('setGroupMemberRole')).toBe('membership');
        expect(toGroupFormationOperationKind('grantGroupPublication')).toBe('membership');
        expect(toGroupFormationOperationKind('revokeGroupPublication')).toBe('membership');
        expect(toGroupFormationOperationKind('subscribeGroupTopic')).toBe('other');
        expect(toGroupFormationOperationKind('unsubscribeGroupTopic')).toBe('other');
        expect(toGroupFormationOperationKind('createGroup')).toBe('other');
        expect(toGroupFormationOperationKind('unknown-op')).toBe('other');
    });

    it.each(Object.entries(STAGE_TRANSITION_OPERATIONS))('buckets %s as a stage transition', (operation, kind) => {
        expect(toGroupFormationOperationKind(operation)).toBe(kind);
    });

    // The valve writes `transportState` alone and enters no transition table
    // row (product decision 25), so it is not a stage transition.
    it.each(['pauseGroupTransport', 'resumeGroupTransport'])('leaves %s outside the stage bucket', (operation) => {
        expect(toGroupFormationOperationKind(operation)).toBe('other');
    });

    it('counts a lifecycle transition where the burst artifacts can see it', () => {
        const recorder = createGroupFormationMetricsRecorder();

        recorder.groupMutation({ operation: 'planGroupLayout', outcome: 'write' });
        recorder.groupMutation({ operation: 'connectGroup', outcome: 'write' });
        recorder.groupMutation({ operation: 'activateGroup', outcome: 'rejected' });

        const metrics = recorder.readMetrics();
        expect(metrics.groupMutationCount.stageTransition).toEqual({ write: 2, noOp: 0, rejected: 1 });
        expect(metrics.groupMutationCount.other).toEqual({ write: 0, noOp: 0, rejected: 0 });
    });

    // The promotion is not a transition: it lands the accepted layout without
    // touching stage, epoch, electorate or attempt count.
    it('leaves applyPlannedLayout outside the stage bucket', () => {
        expect(toGroupFormationOperationKind('applyPlannedLayout')).toBe('other');
    });

    // The bucket reserved in slice 13a now has its writer, and it must hold
    // that writer alone: a status write is not a stage transition, so routing
    // it into `stageTransition` would make the burst artifacts overstate how
    // often a group actually moved.
    it('routes only the status writer into the status bucket', () => {
        const recorder = createGroupFormationMetricsRecorder();
        for (const operation of EVERY_GROUP_MUTATION_OPERATION) {
            recorder.groupMutation({ operation, outcome: 'write' });
        }

        expect(recorder.readMetrics().groupMutationCount.activationStatus).toEqual({
            write: 1,
            noOp: 0,
            rejected: 0
        });
        expect(toGroupFormationOperationKind('updateGroupActivationStatus')).toBe('activationStatus');
    });

    it('starts the status bucket empty', () => {
        expect(emptyGroupFormationMetrics().groupMutationCount.activationStatus).toEqual({
            write: 0,
            noOp: 0,
            rejected: 0
        });
    });

    it('counts group mutations by operation kind and outcome', () => {
        const recorder = createGroupFormationMetricsRecorder();

        recorder.groupMutation({ operation: 'joinGroup', outcome: 'write' });
        recorder.groupMutation({ operation: 'joinGroup', outcome: 'write' });
        recorder.groupMutation({ operation: 'acceptGroupInvite', outcome: 'noOp' });
        recorder.groupMutation({ operation: 'heartbeatPresence', outcome: 'write' });
        recorder.groupMutation({ operation: 'connectPresence', outcome: 'rejected' });

        const metrics = recorder.readMetrics();
        expect(metrics.groupMutationCount.join).toEqual({ write: 2, noOp: 1, rejected: 0 });
        expect(metrics.groupMutationCount.heartbeat).toEqual({ write: 1, noOp: 0, rejected: 0 });
        expect(metrics.groupMutationCount.presenceConnect).toEqual({
            write: 0,
            noOp: 0,
            rejected: 1
        });
        expect(metrics.groupMutationCount.other).toEqual({ write: 0, noOp: 0, rejected: 0 });
    });

    it('classifies presence-summary downstream rows by topic', () => {
        const recorder = createGroupFormationMetricsRecorder();

        recorder.presenceSummary({
            downstreamTopicIds: [
                AppTopics.groupStateEvent,
                AppTopics.groupStateSnapshot,
                AppTopics.groupDirectorySnapshot,
                APP_OUTBOX_RTC_TOPOLOGY_TOPIC
            ]
        });
        recorder.presenceSummary({
            downstreamTopicIds: [AppTopics.groupStateEvent, APP_OUTBOX_RTC_TOPOLOGY_TOPIC]
        });

        const metrics = recorder.readMetrics();
        expect(metrics.presenceSummaryExpansionCount).toBe(2);
        expect(metrics.presenceSummaryWsRowCount).toEqual({ event: 2, snapshot: 1, directory: 1 });
        expect(metrics.presenceSummaryTopologyEntryCount).toBe(2);
        expect(metrics.topologyRecomputeTriggeredCount).toBe(2);
    });

    it('counts topology outbox writes and RTT accepted writes into one triggered total', () => {
        const recorder = createGroupFormationMetricsRecorder();

        recorder.topologyOutboxWritten();
        recorder.topologyOutboxWritten();
        recorder.rttMutation({ topologyEffectCount: 3 });
        recorder.presenceSummary({ downstreamTopicIds: [APP_OUTBOX_RTC_TOPOLOGY_TOPIC] });

        const metrics = recorder.readMetrics();
        expect(metrics.topologyRecomputeTriggeredCount).toBe(3);
        expect(metrics.rttAcceptedWriteCount).toBe(1);
        expect(metrics.rttTopologyEffectCount).toBe(3);
    });

    it('counts WS delivery events by bounded topic dimension', () => {
        const recorder = createGroupFormationMetricsRecorder();

        recorder.wsDelivery({
            kind: 'live-send',
            topicId: AppTopics.overlayTopology,
            recipientCount: 5,
            sentCount: 4
        });
        recorder.wsDelivery({
            kind: 'outbox-send',
            topicId: AppTopics.groupStateSnapshot
        });
        recorder.wsDelivery({
            kind: 'outbox-send',
            topicId: AppTopics.groupStateSnapshot
        });
        recorder.wsDelivery({ kind: 'no-local-recipient', topicId: AppTopics.groupStateEvent });
        recorder.wsFrameSent({ topicId: 'al-control', byteLength: 100 });
        recorder.wsFrameSent({ topicId: 'al-control', byteLength: 250 });
        recorder.wsFrameSent({ topicId: AppTopics.overlayTopology, byteLength: 400 });

        const metrics = recorder.readMetrics();
        expect(metrics.wsOutboxSendCountByTopicId).toEqual({
            [AppTopics.overlayTopology]: 1,
            [AppTopics.groupStateSnapshot]: 2
        });
        expect(metrics.wsOutboxRecipientCountByTopicId).toEqual({
            [AppTopics.overlayTopology]: 5,
            [AppTopics.groupStateSnapshot]: 2
        });
        expect(metrics.wsEgressBytesByTopicId).toEqual({
            'al-control': 350,
            [AppTopics.overlayTopology]: 400
        });
        expect(metrics.wsOutboxNoLocalRecipientCount).toBe(1);

        const drain = {
            kind: 'effect-drain',
            lane: 'durable',
            workerId: 'al-outbound:test',
            durationMs: 4,
            claimedCount: 3,
            completedCount: 1,
            rescheduledCount: 1,
            rejectedCount: 1,
            claimDurationMs: 1,
            runDurationMs: 2,
            releaseDurationMs: 1,
            lostClaimCount: 0,
            lapseReleasedCount: 0,
            startedAtMs: 1,
            claims: [{
                payloadKind: 'send-prepared',
                effectId: 'effect-1',
                expedited: false,
                run: 1,
                startedAtMs: 1,
                durationMs: 2,
                outcome: 'completed',
                retryReason: 'none',
                thrownMessage: 'none',
                commitConflicts: [],
                readyAtMs: null
            }],
            expeditedCount: 0,
            end: 'drained',
            commitConflicts: []
        } as const;
        recorder.outboundWork(drain);
        // A batch disposal or a failure ended counts no rows as settled.
        recorder.outboundWork({ ...drain, end: 'aborted' });
        recorder.outboundWork({ ...drain, end: 'failed' });

        expect(recorder.readMetrics().wsOutboundRejectedWorkCount).toBe(1);
    });

    it('counts each unicast refused because the process\'s lease is not valid, and a reset clears the count', () => {
        const recorder = createGroupFormationMetricsRecorder();
        expect(emptyGroupFormationMetrics().wsUnicastRefusedLeaseLapsedCount).toBe(0);

        recorder.wsDelivery({ kind: 'unicast-refused-lease-lapsed' });
        recorder.wsDelivery({ kind: 'unicast-refused-lease-lapsed' });
        expect(recorder.readMetrics().wsUnicastRefusedLeaseLapsedCount).toBe(2);
        expect(recorder.readMetrics().wsRoomPublicationNoRecipientCount).toBe(0);

        recorder.resetMetrics();
        expect(recorder.readMetrics().wsUnicastRefusedLeaseLapsedCount).toBe(0);
    });

    it('counts each room publication admitted to no recipient, and a reset clears the count', () => {
        const recorder = createGroupFormationMetricsRecorder();
        expect(emptyGroupFormationMetrics().wsRoomPublicationNoRecipientCount).toBe(0);

        recorder.wsDelivery({ kind: 'room-publication-no-recipient' });
        recorder.wsDelivery({ kind: 'room-publication-no-recipient' });
        expect(recorder.readMetrics().wsRoomPublicationNoRecipientCount).toBe(2);

        recorder.resetMetrics();
        expect(recorder.readMetrics().wsRoomPublicationNoRecipientCount).toBe(0);
    });

    it('starts the live-resend counters at zero', () => {
        expect(emptyGroupFormationMetrics().wsLiveResend).toEqual(NO_LIVE_RESEND);
    });

    it.each(LIVE_RESEND_COUNTS)('counts %s among the live-resend counters', (_name, event, moved) => {
        const recorder = createGroupFormationMetricsRecorder();

        recorder.wsDelivery(event);

        expect(recorder.readMetrics().wsLiveResend).toEqual({ ...NO_LIVE_RESEND, ...moved });
    });

    it('counts each republication and the recipients it named, a send with no room naming none', () => {
        const recorder = createGroupFormationMetricsRecorder();

        recorder.wsDelivery({ kind: 'live-resend', outcome: 'republished', recipientCount: 3 });
        recorder.wsDelivery({ kind: 'live-resend', outcome: 'republished', recipientCount: 2 });
        recorder.wsDelivery({ kind: 'live-resend', outcome: 'republished', recipientCount: 0 });

        const metrics = recorder.readMetrics();
        expect(metrics.wsLiveResend).toEqual({ ...NO_LIVE_RESEND, republished: 3, recipientsResent: 5 });
        expect(metrics.wsOutboxSendCountByTopicId).toEqual({});
    });

    it('counts a republication but no recipients when its recipient count is not a count', () => {
        const recorder = createGroupFormationMetricsRecorder();

        for (const recipientCount of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
            recorder.wsDelivery({ kind: 'live-resend', outcome: 'republished', recipientCount });
        }

        expect(recorder.readMetrics().wsLiveResend).toEqual({ ...NO_LIVE_RESEND, republished: 4 });
    });

    it('routes topic overflow into one bounded bucket', () => {
        const recorder = createGroupFormationMetricsRecorder();

        for (let index = 0; index < 60; index += 1) {
            recorder.wsDelivery({
                kind: 'outbox-send',
                topicId: `unexpected-topic-${index}`
            });
            recorder.wsFrameSent({ topicId: `unexpected-topic-${index}`, byteLength: 1 });
        }

        const metrics = recorder.readMetrics();
        const keys = Object.keys(metrics.wsOutboxSendCountByTopicId);
        expect(keys.length).toBeLessThanOrEqual(51);
        expect(metrics.wsOutboxSendCountByTopicId['untracked-topic-overflow']).toBe(10);
        expect(metrics.wsEgressBytesByTopicId['untracked-topic-overflow']).toBe(10);
    });

    it('never throws on malformed sink input', () => {
        const recorder = createGroupFormationMetricsRecorder();

        expect(() => Reflect.apply(recorder.presenceSummary, recorder, [{ downstreamTopicIds: undefined }])).not.toThrow();
        expect(() =>
            Reflect.apply(recorder.groupMutation, recorder, [{
                operation: 'joinGroup',
                outcome: 'unexpected'
            }])
        ).not.toThrow();
        expect(() => recorder.rttMutation({ topologyEffectCount: Number.NaN })).not.toThrow();

        const metrics = recorder.readMetrics();
        expect(metrics.groupMutationCount.join.rejected).toBe(1);
        expect(metrics.rttAcceptedWriteCount).toBe(1);
        expect(metrics.rttTopologyEffectCount).toBe(0);
    });

    it('round-trips read and reset back to the empty metrics shape', () => {
        const recorder = createGroupFormationMetricsRecorder();

        recorder.groupMutation({ operation: 'joinGroup', outcome: 'write' });
        recorder.topologyOutboxWritten();
        recorder.wsDelivery({
            kind: 'outbox-send',
            topicId: AppTopics.groupStateEvent
        });
        recorder.wsDelivery({ kind: 'live-resend', outcome: 'republished', recipientCount: 2 });
        recorder.wsDelivery({ kind: 'live-resend', outcome: 'not-scheduled', reason: 'owner-full' });

        const observed = recorder.readMetrics();
        expect(observed.groupMutationCount.join.write).toBe(1);
        expect(observed.wsLiveResend.recipientsResent).toBe(2);

        recorder.resetMetrics();
        expect(recorder.readMetrics()).toEqual(emptyGroupFormationMetrics());
        expect(recorder.readMetrics().wsLiveResend).toEqual(NO_LIVE_RESEND);
        expect(observed.groupMutationCount.join.write).toBe(1);
        expect(observed.wsLiveResend.notScheduled.ownerFull).toBe(1);
    });
});
