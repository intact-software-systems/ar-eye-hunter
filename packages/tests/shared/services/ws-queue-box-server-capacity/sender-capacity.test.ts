import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { computeALMessageEnvelopeBytes } from '@shared/al-contracts/al-message-resource-limits.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/al-policy.ts';
import { WsQueueBoxServerCapacityCounts } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import {
    WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    type WsQueueBoxServerCapacityLimits
} from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';
import { WsQueueBoxServerSenderCapacity } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-sender-capacity.ts';

import { toTestALNackPayload } from '../../../al-control-test-payloads.ts';

const T0 = 1_791_883_286_000;
const SIGNAL_TOPIC = 'test.signal';
const ORDERING_TTL_MS = 60 * 60_000;
const THIRTY_MINUTES_MS = 30 * 60_000;
const IDLE_SWEEP_INTERVAL_MS = 60_000;
const LATE_DEADLINE_MS = T0 + 20 * 60_000;

interface SendInput {
    readonly msgId?: string;
    readonly topicId?: string;
    readonly deadlineAtMs?: number;
}

interface CountedSend {
    readonly message: ALMessage;
    readonly peerId?: string;
    readonly nowEpochMs?: number;
}

describe('the WS server sender gate, counting only', () => {
    it('counts the 41st data send of one instant once as send-rate and spends nothing for it', () => {
        const { gate, counts } = createGate();

        const decisions = Array.from({ length: 41 }, (_, index) => admit(gate, { message: toSend({ msgId: `m-${index}` }) }));

        expect(decisions.filter((decision) => decision.left !== undefined).map((decision) => decision.left?.limit))
            .toEqual(['send-rate']);
        expect(counts.getCounts().wouldRefuse).toMatchObject({ sendRate: 1, sendBytes: 0, liveMessages: 0, tracks: 0 });
        expect(counts.getCounts().peaks).toMatchObject({ liveMessages: 40, deepestDraws: { sendRate: 40 } });
        expect(admit(gate, { message: toSend({ msgId: 'm-41' }) }).left?.limit).toBe('send-rate');
        expect(counts.getCounts().peaks.liveMessages).toBe(40);
        expect(admit(gate, { message: toSend({ msgId: 'm-42' }), nowEpochMs: T0 + 50 }).right?.kind).toBe('data');
        expect(counts.getCounts().wouldRefuse.sendRate).toBe(2);
    });

    it('keeps one state per proven peer id across that peer\'s connections, and none for a claimed sender id', () => {
        const { gate, counts } = createGate();
        for (let index = 0; index < 40; index += 1) {
            admit(gate, { message: toSend({ msgId: `m-${index}` }), peerId: 'peer-a' });
        }

        expect(admit(gate, { message: toSend({ msgId: 'other' }), peerId: 'peer-b' }).right?.kind).toBe('data');
        expect(admit(gate, { message: toSend({ msgId: 'again' }), peerId: 'peer-a' }).left?.limit).toBe('send-rate');
        expect(counts.getCounts().held.senders).toBe(2);
    });

    it('passes a control without counting its keys, and counts an exempt signal\'s deadline apart from data', () => {
        const { gate, counts } = createGate();
        const control = newALNackControlMessage(
            { v: 4, msgId: 'c'.repeat(300), senderId: 'peer', ts: T0, traceId: 'trace-sender-capacity' },
            toTestALNackPayload({ msgId: 'm', fromPeerId: 'peer', toPeerId: 'origin', reason: 'overloaded' })
        );

        expect(admit(gate, { message: control }).right).toEqual({ kind: 'control' });
        admit(gate, { message: toSend({ topicId: SIGNAL_TOPIC, deadlineAtMs: T0 + 20_000 }) });
        admit(gate, { message: toSend({ deadlineAtMs: T0 + 90_000 }) });

        expect(counts.getCounts().longestKeys.messageId).toBe('message-1'.length);
        expect(counts.getCounts().peaks.farthestDeadlineAheadMs).toEqual({ data: 90_000, signal: 20_000 });
        expect(counts.getCounts().peaks.liveMessages).toBe(1);
    });

    it('records the longest of each sender-chosen key, a refused one too, and counts only the first failing limit', () => {
        const { gate, counts } = createGate();
        const keyed: ALMessage = {
            ...toSend({ msgId: 'm'.repeat(140) }),
            ordering: { orderingKey: 'k'.repeat(12), seq: 1 },
            qos: {
                dedup: { algo: 'semantic-key', opts: { semanticKey: 's'.repeat(13), windowMs: 1_000 } },
                supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'p'.repeat(14), replacesMsgId: 'r'.repeat(15) } }
            }
        } as ALMessage;

        expect(admit(gate, { message: keyed }).left?.limit).toBe('id-length');
        admit(gate, { message: toSend({ msgId: 'short' }) });

        expect(counts.getCounts().longestKeys).toEqual({
            messageId: 140,
            orderingKey: 12,
            semanticKey: 13,
            supersedenceKey: 14,
            replacesMessageId: 15
        });
        expect(counts.getCounts().wouldRefuse).toMatchObject({ idLength: 1, deadlineHorizon: 0, sendRate: 0 });
        expect(counts.getCounts().peaks.liveMessages).toBe(1);
    });

    it('counts a deadline past the data horizon as deadline-horizon and holds nothing for it', () => {
        const { gate, counts } = createGate();

        admit(gate, { message: toSend({ deadlineAtMs: T0 + THIRTY_MINUTES_MS + 30_001 }) });

        expect(counts.getCounts().wouldRefuse.deadlineHorizon).toBe(1);
        expect(counts.getCounts().peaks).toMatchObject({ liveMessages: 0, deepestDraws: { sendRate: 0, sendBytes: 0 } });
    });

    it('records the live bytes, the tracks and the byte draw the sender holds at its peak', () => {
        const { gate, counts } = createGate();
        const first = { ...toSend({ msgId: 'first' }), ordering: { orderingKey: 'track-a', seq: 1 } };
        const second = { ...toSend({ msgId: 'second' }), ordering: { orderingKey: 'track-b', seq: 1 } };

        admit(gate, { message: first });
        admit(gate, { message: second });

        const bytes = toEnvelopeBytes(first) + toEnvelopeBytes(second);
        expect(counts.getCounts().peaks).toMatchObject({
            liveMessages: 2,
            liveBytes: bytes,
            tracks: 2,
            deepestDraws: { sendRate: 2, sendBytes: bytes }
        });
    });

    it('counts the live messages past the sender\'s limit', () => {
        const limits: WsQueueBoxServerCapacityLimits = {
            ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
            sender: { ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender, liveMessages: 2 }
        };
        const { gate, counts } = createGate(limits);

        ['a', 'b', 'c'].forEach((msgId) => admit(gate, { message: toSend({ msgId }) }));

        expect(counts.getCounts().wouldRefuse).toMatchObject({ liveMessages: 1, sendRate: 0 });
        expect(counts.getCounts().peaks).toMatchObject({ liveMessages: 2, deepestDraws: { sendRate: 2 } });
    });

    it('evicts a sender that holds nothing once a minute passes, on a later call of the gate', () => {
        const { gate, counts } = createGate();
        admit(gate, { message: toSend({ msgId: 'brief', deadlineAtMs: T0 + 1_000 }), peerId: 'idle' });
        admit(gate, { message: toSend({ msgId: 'held', deadlineAtMs: LATE_DEADLINE_MS }), peerId: 'busy' });
        expect(counts.getCounts().held.senders).toBe(2);

        const early = toSend({ msgId: 'early', deadlineAtMs: LATE_DEADLINE_MS });
        admit(gate, { message: early, peerId: 'busy', nowEpochMs: T0 + IDLE_SWEEP_INTERVAL_MS - 1 });
        expect(counts.getCounts().held.senders).toBe(2);

        const late = toSend({ msgId: 'late', deadlineAtMs: LATE_DEADLINE_MS });
        admit(gate, { message: late, peerId: 'busy', nowEpochMs: T0 + IDLE_SWEEP_INTERVAL_MS });
        expect(counts.getCounts().held.senders).toBe(1);
    });

    it('keeps a sender whose ordering track the stores still hold, though its ledger is empty', () => {
        const { gate, counts } = createGate();
        const ordered = { ...toSend({ msgId: 'ordered', deadlineAtMs: T0 + 1_000 }), ordering: { orderingKey: 'track', seq: 1 } };
        admit(gate, { message: ordered, peerId: 'ordered-peer' });

        admit(gate, { message: toSend({ msgId: 'later' }), peerId: 'other', nowEpochMs: T0 + IDLE_SWEEP_INTERVAL_MS });

        expect(counts.getCounts().held.senders).toBe(2);
    });

    it('drops every sender\'s state when disposed', () => {
        const { gate, counts } = createGate();
        admit(gate, { message: toSend({ msgId: 'a' }), peerId: 'first' });
        admit(gate, { message: toSend({ msgId: 'b' }), peerId: 'second' });

        gate.dispose();

        expect(counts.getCounts().held.senders).toBe(0);
    });
});

function createGate(limits: WsQueueBoxServerCapacityLimits = WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS): {
    readonly gate: WsQueueBoxServerSenderCapacity;
    readonly counts: WsQueueBoxServerCapacityCounts;
} {
    const counts = new WsQueueBoxServerCapacityCounts(limits);
    const gate = new WsQueueBoxServerSenderCapacity({
        counts,
        trackHoldMs: ORDERING_TTL_MS,
        isExemptSignal: (message) => message.route.topicId === SIGNAL_TOPIC
    });
    return { gate, counts };
}

function admit(gate: WsQueueBoxServerSenderCapacity, send: CountedSend): ReturnType<WsQueueBoxServerSenderCapacity['admitSend']> {
    return gate.admitSend({
        message: send.message,
        connectionPeerId: send.peerId ?? 'peer',
        effective: normalizeALQosPolicy(send.message).effective,
        nowEpochMs: send.nowEpochMs ?? T0,
        durableEffectTtlMs: THIRTY_MINUTES_MS
    });
}

function toSend(input: SendInput): ALMessage {
    const topicId = input.topicId ?? 'room.chat';
    const message = newALBroadcastMessage({
        createdAtEpochMs: T0,
        senderId: 'claimed-sender',
        route: { topicId, resourceId: 'resource-1', contextId: 'room' },
        scope: 'room',
        typeId: topicId,
        resource: { text: 'hello' },
        options: { groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' } }
    });
    return {
        ...message,
        id: { ...message.id, msgId: input.msgId ?? 'message-1' },
        constraints: { expiresAtMs: input.deadlineAtMs ?? T0 + 30_000 }
    };
}

function toEnvelopeBytes(message: ALMessage): number {
    return computeALMessageEnvelopeBytes(message).right ?? Number.NaN;
}
