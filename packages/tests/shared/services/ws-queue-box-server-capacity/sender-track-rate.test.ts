import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/al-policy.ts';
import { AL_ORDERED_TRACK_RATE_LIMITS } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import { WsQueueBoxServerCapacityCounts } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import {
    WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    type WsQueueBoxServerCapacityLimits
} from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';
import { WsQueueBoxServerSenderCapacity } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-sender-capacity.ts';

import { createCapacityService, dispatchFrame, toMessage } from './socket-ingress-capacity-fixture.ts';

const T0 = 1_791_883_286_000;
const ORDERING_TTL_MS = 60 * 60_000;
const THIRTY_MINUTES_MS = 30 * 60_000;
const DEFAULTS = WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS;

interface TrackSend {
    readonly msgId: string;
    readonly orderingKey: string;
    readonly atMs: number;
    readonly typeId?: string;
    /** 30 s after the send unless given. */
    readonly deadlineAtMs?: number;
}

describe('the WS server sender gate counting the ordered track rate', () => {
    it('defaults the track rate to the browser\'s own figure: 2 a second, burst 2', () => {
        expect(DEFAULTS.sender.trackSendRate).toEqual({
            perSecond: AL_ORDERED_TRACK_RATE_LIMITS.sendsPerSecond,
            burst: AL_ORDERED_TRACK_RATE_LIMITS.burst
        });
    });

    it('counts a track sent 3 a second from the third send of each second, and admits every send', () => {
        const { gate, counts } = createGate();
        const overBySend = Array.from({ length: 15 }, (_, index) => {
            const second = Math.floor(index / 3);
            const atMs = T0 + second * 1_000 + (index % 3);
            const before = counts.getCounts().overTrackRate;
            expect(admit(gate, { msgId: `m-${index}`, orderingKey: 'track', atMs }).right?.kind).toBe('data');
            return counts.getCounts().overTrackRate - before;
        });

        expect(overBySend).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
        expect(counts.getCounts().refused).toMatchObject({ sendRate: 0, sendBytes: 0, tracks: 0 });
    });

    it('counts no send of two tracks sent 2 a second each, one sender on one stream', () => {
        const { gate, counts } = createGate();
        for (let index = 0; index < 20; index += 1) {
            const atMs = T0 + index * 500;
            admit(gate, { msgId: `a-${index}`, orderingKey: 'track-a', atMs });
            admit(gate, { msgId: `b-${index}`, orderingKey: 'track-b', atMs });
        }

        expect(counts.getCounts().overTrackRate).toBe(0);
        expect(counts.getCounts().peaks.liveMessages).toBe(40);
    });

    it('charges a copy of an admitted id once, as the browser charges by message, and counts the next new send', () => {
        const { gate, counts } = createGate();

        admit(gate, { msgId: 'first', orderingKey: 'track', atMs: T0 });
        admit(gate, { msgId: 'first', orderingKey: 'track', atMs: T0 + 1 });
        admit(gate, { msgId: 'second', orderingKey: 'track', atMs: T0 + 2 });
        admit(gate, { msgId: 'first', orderingKey: 'track', atMs: T0 + 3 });
        expect(counts.getCounts().overTrackRate).toBe(0);

        admit(gate, { msgId: 'third', orderingKey: 'track', atMs: T0 + 4 });
        expect(counts.getCounts().overTrackRate).toBe(1);
        admit(gate, { msgId: 'third', orderingKey: 'track', atMs: T0 + 5 });
        expect(counts.getCounts().overTrackRate).toBe(1);
    });

    it('charges nothing to the track for a send the session\'s bucket refuses', () => {
        const { gate, counts } = createGate();
        for (let index = 0; index < 44; index += 1) {
            admit(gate, { msgId: `fill-${index}`, orderingKey: `fill-${index}`, atMs: T0, typeId: 'busy.v1' });
        }
        const refused = admit(gate, { msgId: 'refused', orderingKey: 'track', atMs: T0, typeId: 'busy.v1' });
        expect(refused.left?.limit).toBe('send-rate');

        // 100 ms later the session's bucket holds 2 tokens again; the track's bucket still holds its burst of 2.
        admit(gate, { msgId: 'after-1', orderingKey: 'track', atMs: T0 + 100, typeId: 'busy.v1' });
        admit(gate, { msgId: 'after-2', orderingKey: 'track', atMs: T0 + 100, typeId: 'busy.v1' });

        expect(counts.getCounts().overTrackRate).toBe(0);
        expect(counts.getCounts().refused.sendRate).toBe(1);
    });

    it('charges nothing to the track for a send the ledger refuses', () => {
        const limits: WsQueueBoxServerCapacityLimits = {
            ...DEFAULTS,
            sender: { ...DEFAULTS.sender, liveMessages: 1 }
        };
        const { gate, counts } = createGate(limits);

        admit(gate, { msgId: 'held', orderingKey: 'other-track', atMs: T0, deadlineAtMs: T0 + 10 });
        expect(admit(gate, { msgId: 'refused', orderingKey: 'track', atMs: T0 }).left?.limit).toBe('live-messages');
        // Each deadline frees the ledger for the next send, 10 ms apart: the track's bucket refills almost nothing.
        admit(gate, { msgId: 'after-1', orderingKey: 'track', atMs: T0 + 10, deadlineAtMs: T0 + 20 });
        admit(gate, { msgId: 'after-2', orderingKey: 'track', atMs: T0 + 20, deadlineAtMs: T0 + 30 });

        expect(counts.getCounts().refused.liveMessages).toBe(1);
        expect(counts.getCounts().peaks.liveMessages).toBe(1);
        expect(counts.getCounts().overTrackRate).toBe(0);
    });

    it('meets a retried copy of an admitted message at the gate again: the socket ingress judges every copy', async () => {
        const limits: WsQueueBoxServerCapacityLimits = {
            ...DEFAULTS,
            sender: { ...DEFAULTS.sender, sendRate: { perSecond: 1, burst: 1 }, streamSendRate: { perSecond: 1, burst: 1 } }
        };
        const fixture = await createCapacityService({ limits });
        const ordered: ALMessage = { ...toMessage('ordered'), ordering: { orderingKey: 'track', seq: 1 } };

        // The first frame spends its stream's floor and the copy the session's bucket; the second copy finds both empty.
        await dispatchFrame(fixture, ordered);
        await dispatchFrame(fixture, ordered);
        await dispatchFrame(fixture, ordered);

        expect(fixture.counts.getCounts().refused.sendRate).toBe(1);
        expect(fixture.counts.getCounts().overTrackRate).toBe(0);
        await fixture.dispose();
    });
});

function createGate(limits: WsQueueBoxServerCapacityLimits = DEFAULTS): {
    readonly gate: WsQueueBoxServerSenderCapacity;
    readonly counts: WsQueueBoxServerCapacityCounts;
} {
    const counts = new WsQueueBoxServerCapacityCounts(limits);
    const gate = new WsQueueBoxServerSenderCapacity({
        counts,
        trackHoldMs: ORDERING_TTL_MS,
        isExemptSignal: () => false
    });
    return { gate, counts };
}

function admit(
    gate: WsQueueBoxServerSenderCapacity,
    send: TrackSend
): ReturnType<WsQueueBoxServerSenderCapacity['admitSend']> {
    const message = toOrderedSend(send);
    return gate.admitSend({
        message,
        connectionPeerId: 'peer',
        effective: normalizeALQosPolicy(message).effective,
        nowEpochMs: send.atMs,
        durableEffectTtlMs: THIRTY_MINUTES_MS
    });
}

function toOrderedSend(send: TrackSend): ALMessage {
    const message = newALBroadcastMessage({
        createdAtEpochMs: T0,
        senderId: 'claimed-sender',
        route: { topicId: 'room.chat', resourceId: 'resource-1', contextId: 'room' },
        scope: 'room',
        typeId: send.typeId ?? 'chat.message.v1',
        resource: { text: 'hello' },
        options: { groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' } }
    });
    return {
        ...message,
        id: { ...message.id, msgId: send.msgId },
        ordering: { orderingKey: send.orderingKey, seq: 1 },
        constraints: { expiresAtMs: send.deadlineAtMs ?? send.atMs + 30_000 }
    };
}
