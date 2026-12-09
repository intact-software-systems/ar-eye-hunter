import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALOutboundDispatchPlan, ALOutboundRepairRequest } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { computeALOutboundDispatch } from '@shared/alm/outbound/compute-al-outbound-dispatch.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    runOutboundWorkTask,
    type OutboundTestStores
} from './outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from './outbound-test-payload.ts';

import { toTestALNackPayload } from '../../al-control-test-payloads.ts';

const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };

/** The trigger each cause's repair request names; a gap NACK names the missing sequence. */
const REPAIR_TRIGGER_BY_CAUSE = { 'ack-timeout': 'ack-timeout', nack: 'nack' } as const;

describe('retained room authority through repair scheduling', () => {
    it.each(['ack-timeout', 'nack'] as const)('carries a direct physical key and captured policy into %s repair', async (cause) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const stores = createDefaultOutboundTestStores();
        const message = createOrderedRoomSnapshot(cause, 1);
        const revealing = createOrderedRoomSnapshot(cause, 2);
        const referenceKeys = new Map([[message.id.msgId, (await admitDirect(stores, message, cause === 'ack-timeout' ? 5 : 60_000)).key]]);
        if (cause === 'nack') {
            referenceKeys.set(revealing.id.msgId, (await admitDirect(stores, revealing, 60_000)).key);
        }
        const requests: { readonly msgId: string; readonly request: ALOutboundRepairRequest; }[] = [];
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            planOutgoingMessage: (msg) => toPlan(msg, 60_000),
            planRepairMessage: async (msg, request) => {
                requests.push({ msgId: msg.id.msgId, request });
                return toPlan(msg, 60_000);
            },
            sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
        });
        await runOutboundWorkTask(runtime);
        if (cause === 'ack-timeout') {
            vi.setSystemTime(Date.now() + 6);
        }
        if (cause === 'nack') {
            await runtime.acceptControlMessage(
                newALNackControlMessage(
                    { v: 4, msgId: 'nack', senderId: 'frozen-session', ts: 1, traceId: 'trace-outbound-room-repair-authority' },
                    toTestALNackPayload({
                        msgId: revealing.id.msgId,
                        fromPeerId: 'frozen-session',
                        logicalRecipientPeerId: 'frozen-session',
                        toPeerId: 'self',
                        reason: 'gap',
                        observedAtEpochMs: 1,
                        orderingKey: toALOrderingTrackKey(revealing),
                        expectedSeq: 1,
                        missingRanges: [{ from: 1, to: 1 }]
                    })
                ),
                'peer'
            );
        }
        // Drain the timeout and its repair hint at this clock value: polling would advance fake Date
        // through another timeout window and legitimately exhaust the receipt before its hint runs.
        await runOutboundWorkTask(runtime);
        await runOutboundWorkTask(runtime);
        // A gap NACK's hint is planned on the message it names and then on the sequence it misses.
        expect(requests.map(({ msgId }) => msgId)).toEqual(
            cause === 'nack' ? [revealing.id.msgId, message.id.msgId] : [message.id.msgId]
        );
        for (const { msgId, request } of requests) {
            expect(request).toMatchObject({
                trigger: REPAIR_TRIGGER_BY_CAUSE[cause],
                referenceKey: referenceKeys.get(msgId),
                admittedAudience: ['frozen-session']
            });
        }
    });
});

/** Seq `seq` of the room's snapshot track; a gap NACK about seq 2 names seq 1 missing. */
function createOrderedRoomSnapshot(cause: string, seq: number): ALMessage {
    const message = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'self',
        route: { topicId: 'raw-snapshot', resourceId: `room-${seq}`, contextId: cause },
        scope: 'room',
        typeId: 'snapshot.v1',
        resource: {},
        options: {
            ttlMs: 30_000,
            groupRef: { ...SCOPE, groupId: 'room' }
        }
    });
    return { ...message, ordering: { orderingKey: 'snapshot', epoch: 0, seq } };
}

function toPlan(msg: ALMessage, timeoutMs: number): ALOutboundDispatchPlan<OutboundTestPayload> {
    return {
        msg,
        lane: 'durable',
        dropReasonCode: undefined,
        preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }],
        admittedAudience: ['frozen-session'],
        ackTracking: { enabled: true, timeoutMs, maxAttempts: 1, expectedPeerIds: ['frozen-session'], nextHopPeerIds: ['frozen-session'], mode: 'receiver' },
        repairTracking: { enabled: true, algo: 'retransmit', maxAttempts: 2 }
    };
}

async function admitDirect(stores: OutboundTestStores, message: ALMessage, timeoutMs: number) {
    const entry = QueueBoxUtilities.toResourceEntryFromMsg(message, 'outbox', Temporal.Now.instant());
    const read = await stores.admissionStore.readOutgoingMessage({
        msg: message,
        observedCanonicalEntry: entry,
        intent: 'dequeue',
        stampsAppliedSupersedence: false,
        planner: (msg) => toPlan(msg, timeoutMs)
    });
    const computed = computeALOutboundDispatch({
        read,
        outboxEntry: entry,
        dispatchAtMs: Date.now(),
        intent: 'dequeue',
        phase: 'dequeue',
        options: { observedOutboxEntry: entry }
    });
    if (!computed.bundle || await stores.admissionStore.commitBundle(computed.bundle) !== 'committed') {
        throw new Error('Direct room fixture admission failed');
    }
    return entry;
}
