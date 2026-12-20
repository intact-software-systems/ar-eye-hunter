import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/al-policy.ts';
import {
    AL_ORDERED_TRACK_RATE_LIMITS,
    toALOrderedTrackRateCharge
} from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import { WsQueueBoxServerCapacityCounts } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import {
    WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    type WsQueueBoxServerCapacityLimits
} from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';
import { WsQueueBoxServerSenderCapacity } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-sender-capacity.ts';

import {
    createCapacityService,
    dispatchFrame,
    readNacks,
    readOwner,
    toMessage
} from './socket-ingress-capacity-fixture.ts';

import { createDefaultOrderedTrackRate } from '../../../shared-web/default-ordered-track-rate.ts';

const T0 = 1_791_883_286_000;
const ORDERING_TTL_MS = 60 * 60_000;
const THIRTY_MINUTES_MS = 30 * 60_000;
const DEFAULTS = WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS;
/**
 * How much more bunched than the browser charged them one track's frames may arrive and all be admitted: the server's
 * burst past the browser's, at the rate both share.
 */
const BUNCHING_ABSORBED_MS = (DEFAULTS.sender.trackSendRate.burst - AL_ORDERED_TRACK_RATE_LIMITS.burst) * 1_000 /
    AL_ORDERED_TRACK_RATE_LIMITS.sendsPerSecond;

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
    it('defaults the track rate to the browser\'s rate, 2 a second, with a burst of 4 that absorbs 1 s of bunching', () => {
        expect(DEFAULTS.sender.trackSendRate).toEqual({ perSecond: 2, burst: 4 });
        expect(DEFAULTS.sender.trackSendRate.perSecond).toBe(AL_ORDERED_TRACK_RATE_LIMITS.sendsPerSecond);
        expect(BUNCHING_ABSORBED_MS).toBe(1_000);
    });

    it('counts the tracks of one sender to the figure the browser holds its room tracks to, 256', () => {
        expect(DEFAULTS.sender.tracks).toBe(256);
        expect(AL_ORDERED_TRACK_RATE_LIMITS.roomTracks).toBe(DEFAULTS.sender.tracks);
    });

    it('refuses the third send of each second of a track sent 3 a second once its burst is spent, and charges the refusal nothing', () => {
        const { gate, counts } = createGate();
        const refusals = Array.from({ length: 15 }, (_, index) => {
            const second = Math.floor(index / 3);
            const atMs = T0 + second * 1_000 + (index % 3);
            return admit(gate, { msgId: `m-${index}`, orderingKey: 'track', atMs }).left;
        });

        const refused = { code: 'capacity', limit: 'track-rate', message: expect.stringContaining('track-rate') };
        // The burst of 4 covers the first two seconds' one send more than the rate each.
        expect(refusals).toEqual([
            ...[undefined, undefined, undefined],
            ...[undefined, undefined, undefined],
            ...[undefined, undefined, refused],
            ...[undefined, undefined, refused],
            ...[undefined, undefined, refused]
        ]);
        expect(refusals[8]?.message).toBe('The track-rate limit does not hold a cost of 1 now; it does in 498 ms.');
        expect(counts.getCounts().refused).toMatchObject({ trackRate: 3, sendRate: 0, sendBytes: 0, tracks: 0 });
        expect(counts.getCounts().peaks.liveMessages).toBe(12);
    });

    it('admits a refused track send once its track has refilled one send', () => {
        const { gate } = createGate();
        for (const msgId of ['first', 'second', 'third', 'fourth']) {
            admit(gate, { msgId, orderingKey: 'track', atMs: T0 });
        }

        expect(admit(gate, { msgId: 'fifth', orderingKey: 'track', atMs: T0 + 499 }).left?.limit).toBe('track-rate');
        expect(admit(gate, { msgId: 'fifth', orderingKey: 'track', atMs: T0 + 500 }).right?.kind).toBe('data');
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
        const browser = createDefaultOrderedTrackRate();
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
            // The browser's own check admits each send first: this client is honest.
            expect(browser.charge(toALOrderedTrackRateCharge(message, send.atMs)!).left).toBeUndefined();
            expect(admit(gate, send).left).toBeUndefined();
        }

        expect(counts.getCounts().refused.trackRate).toBe(0);
    });

    it('refuses a rate track past the sender\'s tracks until a held bucket has refilled, within one refill window', () => {
        const limits: WsQueueBoxServerCapacityLimits = { ...DEFAULTS, sender: { ...DEFAULTS.sender, tracks: 1 } };
        const { gate } = createGate(limits);

        admit(gate, { msgId: 'a-1', orderingKey: 'cursor', room: 'room-a', seq: 1, atMs: T0 });
        const refused = admit(gate, { msgId: 'b-1', orderingKey: 'cursor', room: 'room-b', seq: 2, atMs: T0 });

        expect(refused.left).toEqual({
            code: 'capacity',
            limit: 'track-rate',
            message: 'The track-rate limit does not hold a cost of 1 now; it does in 2000 ms.'
        });
        // The stated wait is the whole refill window, an upper bound: the held bucket spent one token, so it has
        // refilled, and frees its slot, 500 ms later.
        expect(admit(gate, { msgId: 'b-1', orderingKey: 'cursor', room: 'room-b', seq: 2, atMs: T0 + 499 }).left?.limit)
            .toBe('track-rate');
        expect(admit(gate, { msgId: 'b-1', orderingKey: 'cursor', room: 'room-b', seq: 2, atMs: T0 + 500 }).left)
            .toBeUndefined();
    });

    it('charges a copy of an admitted id once, as the browser charges by message, and judges a refused id again', () => {
        const { gate, counts } = createGate();

        admit(gate, { msgId: 'first', orderingKey: 'track', atMs: T0 });
        admit(gate, { msgId: 'first', orderingKey: 'track', atMs: T0 + 1 });
        admit(gate, { msgId: 'second', orderingKey: 'track', atMs: T0 + 2 });
        admit(gate, { msgId: 'third', orderingKey: 'track', atMs: T0 + 2 });
        admit(gate, { msgId: 'fourth', orderingKey: 'track', atMs: T0 + 2 });
        expect(admit(gate, { msgId: 'first', orderingKey: 'track', atMs: T0 + 3 }).right?.kind).toBe('data');
        expect(counts.getCounts().refused.trackRate).toBe(0);

        expect(admit(gate, { msgId: 'fifth', orderingKey: 'track', atMs: T0 + 4 }).left?.limit).toBe('track-rate');
        expect(admit(gate, { msgId: 'fifth', orderingKey: 'track', atMs: T0 + 5 }).left?.limit).toBe('track-rate');
        expect(counts.getCounts().refused.trackRate).toBe(2);
    });

    it('charges a copy of an id charged on another rate track to the track it names', () => {
        const { gate, counts } = createGate();
        for (const seq of [1, 2, 3, 4]) {
            admit(gate, { msgId: `hot-${seq}`, orderingKey: 'hot', seq, atMs: T0 });
        }
        admit(gate, { msgId: 'copied', orderingKey: 'cheap', atMs: T0 });

        expect(admit(gate, { msgId: 'copied', orderingKey: 'hot', seq: 5, atMs: T0 }).left?.limit).toBe('track-rate');
        expect(counts.getCounts().refused.trackRate).toBe(1);
    });

    it('refuses a client that offers each id stale on a spare track and then again on one track past its rate', async () => {
        const fixture = await createCapacityService({});
        const toOrdered = (msgId: string, orderingKey: string, seq: number): ALMessage => ({
            ...toMessage(msgId),
            ordering: { orderingKey, seq }
        });
        for (const seq of [1, 2, 3, 4]) {
            await dispatchFrame(fixture, toOrdered(`hot-${seq}`, 'hot', seq));
        }
        await dispatchFrame(fixture, toOrdered('spare-head', 'spare', 1));

        // The spare track is past seq 1, so the store refuses this copy behind the gate, which charged it.
        await dispatchFrame(fixture, toOrdered('copied', 'spare', 1));
        await expect(readOwner(fixture, 'copied')).resolves.toBeUndefined();
        await dispatchFrame(fixture, toOrdered('copied', 'hot', 5));

        await expect(readOwner(fixture, 'copied')).resolves.toBeUndefined();
        expect(fixture.counts.getCounts().refused.trackRate).toBe(1);
        expect(readNacks(fixture.socket).map((nack) => [nack.msgId, nack.reason])).toEqual([['copied', 'overloaded']]);
        await fixture.dispose();
    });

    it('charges nothing to the track for a send the session\'s bucket refuses', () => {
        const { gate, counts } = createGate();
        for (let index = 0; index < 44; index += 1) {
            admit(gate, { msgId: `fill-${index}`, orderingKey: `fill-${index}`, atMs: T0, typeId: 'busy.v1' });
        }
        const refused = admit(gate, { msgId: 'refused', orderingKey: 'track', atMs: T0, typeId: 'busy.v1' });
        expect(refused.left?.limit).toBe('send-rate');

        // 200 ms later the session's bucket holds 4 tokens again; the track's bucket still holds its burst of 4.
        for (const msgId of ['after-1', 'after-2', 'after-3', 'after-4']) {
            admit(gate, { msgId, orderingKey: 'track', atMs: T0 + 200, typeId: 'busy.v1' });
        }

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
        for (const step of [1, 2, 3, 4]) {
            const atMs = T0 + step * 10;
            admit(gate, { msgId: `after-${step}`, orderingKey: 'track', atMs, deadlineAtMs: atMs + 10 });
        }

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

describe('an honest browser\'s track, charged at its offer and judged by the WS server at its arrival', () => {
    it('admits every send whose frames arrive at most 1 s more bunched than the browser charged them', () => {
        // Its first two frames are delayed 20 ms more than the rest.
        expect(sendHonestly([[0, 30], [0, 30], [500, 510], [1_000, 1_010]])).toEqual([
            undefined,
            undefined,
            undefined,
            undefined
        ]);
        // A queue holds the browser's full rate for exactly the bound and writes it in one flush.
        const flushAtMs = BUNCHING_ABSORBED_MS;
        expect(sendHonestly([[0, flushAtMs], [0, flushAtMs], [500, flushAtMs], [1_000, flushAtMs], [1_500, 1_500]]))
            .toEqual([undefined, undefined, undefined, undefined, undefined]);
    });

    it('refuses the send that arrives past 1 s of bunching `track-rate`', () => {
        const flushAtMs = BUNCHING_ABSORBED_MS + 1;
        expect(sendHonestly([[0, flushAtMs], [0, flushAtMs], [500, flushAtMs], [1_000, flushAtMs], [1_500, 1_500]]))
            .toEqual([undefined, undefined, undefined, undefined, 'track-rate']);
        // Five sends charged at the browser's full rate, written in one flush 1.6 s after the first.
        expect(sendHonestly([[0, 1_600], [0, 1_600], [500, 1_600], [1_000, 1_600], [1_500, 1_600]])).toEqual([
            undefined,
            undefined,
            undefined,
            undefined,
            'track-rate'
        ]);
    });
});

/**
 * Sends one honest track, each send a `[charged at, arrives at]` pair in ms after T0: the browser's own check admits
 * each at its charge, and the gate judges it at its arrival. Answers each send's refused limit, if any.
 */
function sendHonestly(
    sends: readonly (readonly [chargeAtMs: number, arriveAtMs: number])[]
): readonly (string | undefined)[] {
    const { gate } = createGate();
    const browser = createDefaultOrderedTrackRate();
    return sends.map(([chargeAtMs, arriveAtMs], index) => {
        const send = { msgId: `m-${index}`, orderingKey: 'cursor', seq: index + 1, atMs: T0 + arriveAtMs };
        expect(browser.charge(toALOrderedTrackRateCharge(toOrderedSend(send), T0 + chargeAtMs)!).left).toBeUndefined();
        return admit(gate, send).left?.limit;
    });
}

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
