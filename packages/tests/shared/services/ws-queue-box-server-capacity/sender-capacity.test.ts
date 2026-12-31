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
    readonly typeId?: string;
    readonly text?: string;
    readonly deadlineAtMs?: number;
}

interface CountedSend {
    readonly message: ALMessage;
    readonly peerId?: string;
    readonly nowEpochMs?: number;
    readonly waitsForRoom?: boolean;
}

describe('the WS server sender gate', () => {
    it('counts the 45th data send of one stream at one instant, past its floor of 4 and the session\'s 40, once as send-rate and spends nothing for it', () => {
        const { gate, counts } = createGate();

        const decisions = Array.from({ length: 45 }, (_, index) => admit(gate, { message: toSend({ msgId: `m-${index}` }) }));

        expect(decisions.filter((decision) => decision.left !== undefined).map((decision) => decision.left?.limit))
            .toEqual(['send-rate']);
        expect(counts.getCounts().refused).toMatchObject({ sendRate: 1, sendBytes: 0, liveMessages: 0, tracks: 0 });
        expect(counts.getCounts().peaks).toMatchObject({ liveMessages: 44, streams: 1, deepestDraws: { sendRate: 40 } });
        expect(admit(gate, { message: toSend({ msgId: 'm-45' }) }).left?.limit).toBe('send-rate');
        expect(counts.getCounts().peaks.liveMessages).toBe(44);
        expect(admit(gate, { message: toSend({ msgId: 'm-46' }), nowEpochMs: T0 + 50 }).right?.kind).toBe('data');
        expect(counts.getCounts().refused.sendRate).toBe(2);
    });

    // Item 38, the heartbeat case: a saturating stream takes its own floor and the session's buckets, and a quiet stream
    // keeps a floor of its own.
    it('admits every send of a stream sent every 5 s while another stream offers 60 a second for a minute', () => {
        const { gate, counts } = createGate();
        const heartbeats: (string | undefined)[] = [];
        for (let index = 0; index < 3_600; index += 1) {
            const nowEpochMs = T0 + Math.round(index * 1_000 / 60);
            admit(gate, { message: toSend({ msgId: `busy-${index}`, typeId: 'busy.v1', deadlineAtMs: nowEpochMs + 1_000 }), nowEpochMs });
            if (index % 300 === 0) {
                const heartbeat = toSend({ msgId: `heartbeat-${index}`, typeId: 'heartbeat.v1', deadlineAtMs: nowEpochMs + 1_000 });
                heartbeats.push(admit(gate, { message: heartbeat, nowEpochMs }).left?.limit);
            }
        }

        expect(heartbeats).toEqual(Array<undefined>(12).fill(undefined));
        expect(counts.getCounts().refused.sendRate).toBeGreaterThan(0);
    });

    it('admits a sender rotating through 1,000 topics for 10 s no more than both bursts and then both rates: 104 and 52 a second', () => {
        const { gate } = createGate();
        let admitted = 0;
        for (let index = 0; index < 10_000; index += 1) {
            const nowEpochMs = T0 + index;
            const message = toSend({ msgId: `rotating-${index}`, topicId: `topic-${index % 1_000}`, deadlineAtMs: nowEpochMs + 1_000 });
            admitted += admit(gate, { message, nowEpochMs }).left === undefined ? 1 : 0;
        }

        // The session's buckets admit 239, as without floors; each of the 16 floor slots admits one send and frees
        // at its 500 ms refill, 2 a second for 10 s. The 559 sit under the ceiling of 104 + 10 * 52 = 624.
        expect(admitted).toBe(239 + 16 * 2 * 10);
    });

    it('gives the seventeenth live stream no floor, admits it from the session\'s buckets and counts it floorless', () => {
        const { gate, counts } = createGate();
        for (let stream = 0; stream < 17; stream += 1) {
            expect(admit(gate, { message: toSend({ msgId: `m-${stream}`, typeId: `stream-${stream}.v1` }) }).right?.kind).toBe('data');
        }

        expect(counts.getCounts().floorless).toBe(1);
        expect(counts.getCounts().peaks).toMatchObject({ streams: 16, deepestDraws: { sendRate: 1 } });
    });

    it('keeps a sender whose stream still holds its floor, though its ledger is empty and its session buckets full', () => {
        const { gate, counts } = createGate();
        admit(gate, { message: toSend({ msgId: 'first' }), peerId: 'other' });
        const sweepAtMs = T0 + IDLE_SWEEP_INTERVAL_MS;
        // 100 ms before the sweep: a session bucket's token refills in 50 ms, a stream floor's in 500 ms.
        const floor = toSend({ msgId: 'floor', deadlineAtMs: sweepAtMs });
        admit(gate, { message: floor, peerId: 'floor-peer', nowEpochMs: sweepAtMs - 100 });

        admit(gate, { message: toSend({ msgId: 'sweep', deadlineAtMs: LATE_DEADLINE_MS + IDLE_SWEEP_INTERVAL_MS }), peerId: 'other', nowEpochMs: sweepAtMs });

        expect(counts.getCounts().held.senders).toBe(2);
    });

    it('keeps one state per proven peer id across that peer\'s connections, and none for a claimed sender id', () => {
        const { gate, counts } = createGate();
        for (let index = 0; index < 44; index += 1) {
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
                supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'p'.repeat(14), replacesMsgId: 'r'.repeat(15) } }
            }
        } as ALMessage;

        expect(admit(gate, { message: keyed }).left?.limit).toBe('id-length');
        admit(gate, { message: toSend({ msgId: 'short' }) });

        expect(counts.getCounts().longestKeys).toEqual({
            messageId: 140,
            orderingKey: 12,
            supersedenceKey: 14,
            replacesMessageId: 15
        });
        expect(counts.getCounts().refused).toMatchObject({ idLength: 1, deadlineHorizon: 0, sendRate: 0 });
        expect(counts.getCounts().peaks.liveMessages).toBe(1);
    });

    it('counts a deadline past the data horizon as deadline-horizon and holds nothing for it', () => {
        const { gate, counts } = createGate();

        admit(gate, { message: toSend({ deadlineAtMs: T0 + THIRTY_MINUTES_MS + 30_001 }) });

        expect(counts.getCounts().refused.deadlineHorizon).toBe(1);
        expect(counts.getCounts().peaks).toMatchObject({ liveMessages: 0, deepestDraws: { sendRate: 0, sendBytes: 0 } });
    });

    it('records the live bytes, the tracks and the session\'s byte draw the sender holds at its peak', () => {
        const { gate, counts } = createGate();
        // Each is past the stream floor's 32 KiB burst, so each takes the session's buckets.
        const text = 'x'.repeat(40 * 1024);
        const first = { ...toSend({ msgId: 'first', text }), ordering: { orderingKey: 'track-a', seq: 1 } };
        const second = { ...toSend({ msgId: 'second', text }), ordering: { orderingKey: 'track-b', seq: 1 } };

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

        expect(counts.getCounts().refused).toMatchObject({ liveMessages: 1, sendRate: 0 });
        expect(counts.getCounts().peaks).toMatchObject({ liveMessages: 2, streams: 1, deepestDraws: { sendRate: 0 } });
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

    it('refuses a sender\'s 5th message that waits for its room, and admits its other sends and another sender\'s', () => {
        const { gate, counts } = createGate();
        admitWaiting(gate, 4);

        const refused = admit(gate, { message: toSend({ msgId: 'waiting-4' }), waitsForRoom: true });

        expect(refused.left).toMatchObject({ code: 'capacity', limit: 'live-messages' });
        expect(counts.getCounts().refused.liveMessages).toBe(1);
        expect(admit(gate, { message: toSend({ msgId: 'authorized' }) }).right?.kind).toBe('data');
        expect(admit(gate, { message: toSend({ msgId: 'other' }), peerId: 'other', waitsForRoom: true }).right?.kind).toBe('data');
        // The refused message was charged nothing: the 4 waiting and the one authorized are live.
        expect(counts.getCounts().peaks.liveMessages).toBe(5);
    });

    it('counts a second copy of a waiting message once', () => {
        const { gate } = createGate();
        admitWaiting(gate, 3);
        admit(gate, { message: toSend({ msgId: 'waiting-0' }), waitsForRoom: true });

        expect(admit(gate, { message: toSend({ msgId: 'waiting-3' }), waitsForRoom: true }).right?.kind).toBe('data');
        expect(admit(gate, { message: toSend({ msgId: 'waiting-0' }), waitsForRoom: true }).right?.kind).toBe('data');
    });

    it('counts a message once in each store that keeps it', () => {
        const { gate } = createGate();
        admitWaiting(gate, 3);
        const first = toSend({ msgId: 'waiting-0' });
        const storedCopy: ALMessage = { ...first, qos: { ...first.qos, durability: { algo: 'local-inbox' } } };

        expect(admit(gate, { message: storedCopy, waitsForRoom: true }).right?.kind).toBe('data');
        expect(admit(gate, { message: toSend({ msgId: 'next' }), waitsForRoom: true }).left?.limit).toBe('live-messages');
    });

    it('holds a waiting message\'s place until its latest deadline, whatever deadline a later copy names', () => {
        const { gate } = createGate();
        admitWaiting(gate, 4);
        admit(gate, { message: toSend({ msgId: 'waiting-0', deadlineAtMs: T0 + 1 }), waitsForRoom: true });

        const next = toSend({ msgId: 'next' });
        expect(admit(gate, { message: next, nowEpochMs: T0 + 1_000, waitsForRoom: true }).left?.limit).toBe('live-messages');
    });

    it('lets a message wait again once an earlier one passed its deadline', () => {
        const { gate } = createGate();
        admitWaiting(gate, 4);
        const next = toSend({ msgId: 'next', deadlineAtMs: T0 + 60_000 });

        expect(admit(gate, { message: next, nowEpochMs: T0 + 29_999, waitsForRoom: true }).left?.limit).toBe('live-messages');
        expect(admit(gate, { message: next, nowEpochMs: T0 + 30_000, waitsForRoom: true }).right?.kind).toBe('data');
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
        durableEffectTtlMs: THIRTY_MINUTES_MS,
        waitsForRoom: send.waitsForRoom ?? false
    });
}

/** Messages `waiting-0` and on, each waiting to `T0 + 30_000`. */
function admitWaiting(gate: WsQueueBoxServerSenderCapacity, count: number): void {
    for (let index = 0; index < count; index += 1) {
        expect(admit(gate, { message: toSend({ msgId: `waiting-${index}` }), waitsForRoom: true }).right?.kind).toBe('data');
    }
}

function toSend(input: SendInput): ALMessage {
    const topicId = input.topicId ?? 'room.chat';
    const message = newALBroadcastMessage({
        createdAtEpochMs: T0,
        senderId: 'claimed-sender',
        route: { topicId, resourceId: 'resource-1', contextId: 'room' },
        scope: 'room',
        typeId: input.typeId ?? topicId,
        resource: { text: input.text ?? 'hello' },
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
