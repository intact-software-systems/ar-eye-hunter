import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/al-policy.ts';
import {
    AL_ORDERED_TRACK_RATE_LIMITS,
    ALOrderedTrackRate,
    toALOrderedTrackRateTrackId
} from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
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
    /** `room` unless given. */
    readonly room?: string;
    readonly seq?: number;
    /** 30 s after the send unless given. */
    readonly deadlineAtMs?: number;
}

describe('the WS server sender gate enforcing the ordered track rate', () => {
    it('defaults the track rate to the browser\'s own figure: 2 a second, burst 2', () => {
        expect(DEFAULTS.sender.trackSendRate).toEqual({
            perSecond: AL_ORDERED_TRACK_RATE_LIMITS.sendsPerSecond,
            burst: AL_ORDERED_TRACK_RATE_LIMITS.burst
        });
    });

    it('refuses the third send of each second of a track sent 3 a second, and charges the refusal nothing', () => {
        const { gate, counts } = createGate();
        const refusals = Array.from({ length: 15 }, (_, index) => {
            const second = Math.floor(index / 3);
            const atMs = T0 + second * 1_000 + (index % 3);
            return admit(gate, { msgId: `m-${index}`, orderingKey: 'track', atMs }).left;
        });

        const refused = { code: 'capacity', limit: 'track-rate', message: expect.stringContaining('track-rate') };
        expect(refusals).toEqual([
            ...[undefined, undefined, refused],
            ...[undefined, undefined, refused],
            ...[undefined, undefined, refused],
            ...[undefined, undefined, refused],
            ...[undefined, undefined, refused]
        ]);
        expect(refusals[2]?.message).toBe('The track-rate limit does not hold a cost of 1 now; it does in 498 ms.');
        expect(counts.getCounts().refused).toMatchObject({ trackRate: 5, sendRate: 0, sendBytes: 0, tracks: 0 });
        expect(counts.getCounts().peaks.liveMessages).toBe(10);
    });

    it('admits a refused track send once its track has refilled one send', () => {
        const { gate } = createGate();
        admit(gate, { msgId: 'first', orderingKey: 'track', atMs: T0 });
        admit(gate, { msgId: 'second', orderingKey: 'track', atMs: T0 });

        expect(admit(gate, { msgId: 'third', orderingKey: 'track', atMs: T0 + 499 }).left?.limit).toBe('track-rate');
        expect(admit(gate, { msgId: 'third', orderingKey: 'track', atMs: T0 + 500 }).right?.kind).toBe('data');
    });

    it('refuses no send of a sender that has no ordering key, however fast', () => {
        const { gate, counts } = createGate();
        for (let index = 0; index < 20; index += 1) {
            const message = { ...toOrderedSend({ msgId: `u-${index}`, orderingKey: 'unused', atMs: T0 }), ordering: undefined };
            gate.admitSend({
                message,
                connectionPeerId: 'peer',
                effective: normalizeALQosPolicy(message).effective,
                nowEpochMs: T0,
                durableEffectTtlMs: THIRTY_MINUTES_MS
            });
        }

        expect(counts.getCounts().refused.trackRate).toBe(0);
    });

    it('refuses no send of two tracks sent 2 a second each, one sender on one stream', () => {
        const { gate, counts } = createGate();
        for (let index = 0; index < 20; index += 1) {
            const atMs = T0 + index * 500;
            admit(gate, { msgId: `a-${index}`, orderingKey: 'track-a', atMs });
            admit(gate, { msgId: `b-${index}`, orderingKey: 'track-b', atMs });
        }

        expect(counts.getCounts().refused.trackRate).toBe(0);
        expect(counts.getCounts().peaks.liveMessages).toBe(40);
    });

    it('refuses no send of an honest client sending one ordering key 2 a second in each of two rooms', () => {
        const { gate, counts } = createGate();
        const browser = new ALOrderedTrackRate(AL_ORDERED_TRACK_RATE_LIMITS);
        const sends = Array.from({ length: 20 }, (_, index) => ({
            msgId: `${index % 2 === 0 ? 'a' : 'b'}-${index}`,
            orderingKey: 'cursor',
            room: index % 2 === 0 ? 'room-a' : 'room-b',
            // The browser numbers one key's sends on one track whatever room they name.
            seq: index + 1,
            atMs: T0 + Math.floor(index / 2) * 500
        }));

        for (const send of sends) {
            const message = toOrderedSend(send);
            const trackKey = toALOrderedTrackRateTrackId(message) ?? '';
            // The browser's own check admits each send first: this client is honest.
            expect(browser.charge({ msgId: send.msgId, trackKey, nowMs: send.atMs }).left).toBeUndefined();
            expect(admit(gate, send).left).toBeUndefined();
        }

        expect(counts.getCounts().refused.trackRate).toBe(0);
    });

    it('refuses a rate track past the sender\'s tracks until a held bucket has refilled and freed its slot', () => {
        const limits: WsQueueBoxServerCapacityLimits = { ...DEFAULTS, sender: { ...DEFAULTS.sender, tracks: 1 } };
        const { gate } = createGate(limits);

        admit(gate, { msgId: 'a-1', orderingKey: 'cursor', room: 'room-a', seq: 1, atMs: T0 });
        const refused = admit(gate, { msgId: 'b-1', orderingKey: 'cursor', room: 'room-b', seq: 2, atMs: T0 });

        expect(refused.left).toEqual({
            code: 'capacity',
            limit: 'track-rate',
            message: 'The track-rate limit does not hold a cost of 1 now; it does in 1000 ms.'
        });
        expect(admit(gate, { msgId: 'b-1', orderingKey: 'cursor', room: 'room-b', seq: 2, atMs: T0 + 1_000 }).left)
            .toBeUndefined();
    });

    it('charges a copy of an admitted id once, as the browser charges by message, and judges a refused id again', () => {
        const { gate, counts } = createGate();

        admit(gate, { msgId: 'first', orderingKey: 'track', atMs: T0 });
        admit(gate, { msgId: 'first', orderingKey: 'track', atMs: T0 + 1 });
        admit(gate, { msgId: 'second', orderingKey: 'track', atMs: T0 + 2 });
        expect(admit(gate, { msgId: 'first', orderingKey: 'track', atMs: T0 + 3 }).right?.kind).toBe('data');
        expect(counts.getCounts().refused.trackRate).toBe(0);

        expect(admit(gate, { msgId: 'third', orderingKey: 'track', atMs: T0 + 4 }).left?.limit).toBe('track-rate');
        expect(admit(gate, { msgId: 'third', orderingKey: 'track', atMs: T0 + 5 }).left?.limit).toBe('track-rate');
        expect(counts.getCounts().refused.trackRate).toBe(2);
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

        expect(counts.getCounts().refused.trackRate).toBe(0);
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
        expect(counts.getCounts().refused.trackRate).toBe(0);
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
        expect(fixture.counts.getCounts().refused.trackRate).toBe(0);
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
        options: { groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: send.room ?? 'room' } }
    });
    return {
        ...message,
        id: { ...message.id, msgId: send.msgId },
        ordering: { orderingKey: send.orderingKey, seq: send.seq ?? 1 },
        constraints: { expiresAtMs: send.deadlineAtMs ?? send.atMs + 30_000 }
    };
}
