import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { newALEventRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_VOLATILE_SESSION_LIMITS } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { decodeRtcSignalingEnvelope } from '@shared/webrtc/decode-rtc-signaling-message.ts';
import { MAX_HELD_RTC_ICE_CANDIDATES } from '@shared/webrtc/flush-rtc-ice-candidate-queue.ts';
import {
    HELD_INBOUND_RTC_SIGNAL_RECHECK_MS,
    HeldInboundRtcSignals,
    MAX_HELD_INBOUND_RTC_SIGNALS
} from '@shared/webrtc/held-inbound-rtc-signals.ts';
import type { QRtcSignalingMessage } from '@shared/webrtc/qrtc-signaling-contracts.ts';

interface HeldSignalsFixture {
    readonly holds: HeldInboundRtcSignals;
    /** The peers whose signals a delivery would take now. */
    readonly admittedPeerIds: Set<string>;
    /** The offer ids handed on, in order. */
    readonly received: string[];
    /** What receiving a signal does besides being recorded. */
    onReceive: (offerId: string) => void;
    /** Holds one offer of `peerId`, whose id is `offerId`; answers what became of it. */
    hold(peerId: string, offerId: string, options?: SignalOptions): ReturnType<HeldInboundRtcSignals['hold']>;
}

interface SignalOptions {
    readonly ttlMs?: number;
    readonly sdpCharacters?: number;
}

const SELF = 'a-self';

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

it('hands on, once and in the order they arrived, the signals of every peer admitted by then', () => {
    const fixture = createHeldSignalsFixture();
    fixture.hold('z-peer', 'z-1');
    fixture.hold('y-peer', 'y-1');
    fixture.hold('x-peer', 'x-1');
    fixture.hold('z-peer', 'z-2');
    fixture.admittedPeerIds.add('z-peer').add('x-peer');

    fixture.holds.releaseAdmitted();
    fixture.holds.releaseAdmitted();
    expect(fixture.received).toEqual(['z-1', 'x-1', 'z-2']);

    fixture.admittedPeerIds.add('y-peer');
    fixture.holds.releaseAdmitted();
    expect(fixture.received).toEqual(['z-1', 'x-1', 'z-2', 'y-1']);
});

it('decides each signal when its turn comes, since the one before it can take the last free slot', () => {
    const fixture = createHeldSignalsFixture();
    fixture.hold('z-peer', 'z-1');
    fixture.hold('y-peer', 'y-1');
    fixture.admittedPeerIds.add('z-peer').add('y-peer');
    fixture.onReceive = () => {
        fixture.admittedPeerIds.delete('y-peer');
        fixture.holds.releaseAdmitted();
    };

    fixture.holds.releaseAdmitted();

    expect(fixture.received).toEqual(['z-1']);
});

it('keeps a peer\'s signals in the order they arrived when receiving another peer\'s admits and releases that peer', () => {
    const fixture = createHeldSignalsFixture();
    fixture.hold('y-peer', 'y-1');
    fixture.hold('z-peer', 'z-1');
    fixture.hold('y-peer', 'y-2');
    fixture.admittedPeerIds.add('z-peer');
    fixture.onReceive = (offerId) => {
        if (offerId === 'z-1') {
            fixture.admittedPeerIds.add('y-peer');
            fixture.holds.releaseAdmittedOf('y-peer');
        }
    };

    fixture.holds.releaseAdmitted();

    expect(fixture.received).toEqual(['z-1', 'y-1', 'y-2']);
});

it('hands on the signals of one peer alone when only that peer is released', () => {
    const fixture = createHeldSignalsFixture();
    fixture.hold('y-peer', 'y-1');
    fixture.hold('z-peer', 'z-1');
    fixture.hold('z-peer', 'z-2');
    fixture.admittedPeerIds.add('y-peer').add('z-peer');

    fixture.holds.releaseAdmittedOf('z-peer');
    expect(fixture.received).toEqual(['z-1', 'z-2']);

    fixture.holds.releaseAdmitted();
    expect(fixture.received).toEqual(['z-1', 'z-2', 'y-1']);
});

it('keeps a signal that is refused again when it is handed on, without handing it on in the same release', () => {
    const fixture = createHeldSignalsFixture();
    fixture.hold('z-peer', 'z-1');
    fixture.admittedPeerIds.add('z-peer');
    fixture.onReceive = (offerId) => fixture.hold('z-peer', offerId);

    fixture.holds.releaseAdmitted();
    expect(fixture.received).toEqual(['z-1']);

    fixture.holds.releaseAdmitted();
    expect(fixture.received).toEqual(['z-1', 'z-1']);
});

it('hands on the rest when the decision about one of them, or its receiver, fails', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const received: string[] = [];
    const holds = new HeldInboundRtcSignals({
        timers: createDefaultTimers(),
        readServerExpiryEpochMs: () => Date.now(),
        isAdmittedNow: ({ fromId }) => {
            if (fromId === 'undecided') {
                throw new Error('no decision');
            }
            return true;
        },
        receive: async ({ signal }) => {
            if (signal.fromId === 'failing') {
                throw new Error('not received');
            }
            received.push(signal.fromId);
        }
    });
    for (const peerId of ['undecided', 'failing', 'z-peer']) {
        holds.hold(toHeldSignal(peerId, 'offer-1', {}));
    }

    holds.releaseAdmitted();
    await vi.advanceTimersByTimeAsync(0);

    expect(received).toEqual(['z-peer']);
    expect(errorLog).toHaveBeenCalledWith('A held inbound RTC signal failed', new Error('not received'));
    holds.close();
});

it('hands on a signal within the re-check time when nothing announces its admission', async () => {
    const fixture = createHeldSignalsFixture();
    fixture.hold('z-peer', 'z-1');
    await vi.advanceTimersByTimeAsync(5 * HELD_INBOUND_RTC_SIGNAL_RECHECK_MS);
    expect(fixture.received).toEqual([]);

    fixture.admittedPeerIds.add('z-peer');
    await vi.advanceTimersByTimeAsync(HELD_INBOUND_RTC_SIGNAL_RECHECK_MS);

    expect(fixture.received).toEqual(['z-1']);
    expect(vi.getTimerCount()).toBe(0);
});

it('forgets a signal at its own deadline, and runs no timer once nothing is held', async () => {
    const fixture = createHeldSignalsFixture();
    fixture.hold('z-peer', 'short', { ttlMs: 2_500 });
    fixture.hold('z-peer', 'long', { ttlMs: 10_000 });

    await vi.advanceTimersByTimeAsync(2_500);
    fixture.admittedPeerIds.add('z-peer');
    fixture.holds.releaseAdmitted();

    expect(fixture.received).toEqual(['long']);
    expect(vi.getTimerCount()).toBe(0);
});

it('keeps a signal 30 s at most, whatever deadline its sender named', async () => {
    const fixture = createHeldSignalsFixture();
    fixture.hold('z-peer', 'far', { ttlMs: 600_000 });

    await vi.advanceTimersByTimeAsync(30_000);
    fixture.admittedPeerIds.add('z-peer');
    fixture.holds.releaseAdmitted();

    expect(fixture.received).toEqual([]);
});

it('judges the deadline by the server\'s time when the device\'s clock is an hour ahead', () => {
    const received: string[] = [];
    const deviceTimers = createDefaultTimers();
    const holds = new HeldInboundRtcSignals({
        timers: { ...deviceTimers, nowMs: () => deviceTimers.nowMs() + 3_600_000 },
        readServerExpiryEpochMs: () => Date.now(),
        isAdmittedNow: () => true,
        receive: async ({ signal }) => {
            received.push(signal.fromId);
        }
    });
    holds.hold(toHeldSignal('z-peer', 'offer-1', { ttlMs: 30_000 }));

    holds.releaseAdmitted();

    expect(received).toEqual(['z-peer']);
});

it('drops a new signal of a peer that has its share held, and still keeps one of another peer', () => {
    const fixture = createHeldSignalsFixture();
    for (let index = 0; index < MAX_HELD_RTC_ICE_CANDIDATES; index += 1) {
        expect(fixture.hold('z-peer', `z-${index}`)).toBe('held');
    }

    expect(fixture.hold('z-peer', 'z-over')).toBe('over-limit');
    expect(fixture.hold('y-peer', 'y-1')).toBe('held');

    fixture.admittedPeerIds.add('z-peer');
    fixture.holds.releaseAdmitted();
    expect(fixture.received).toHaveLength(MAX_HELD_RTC_ICE_CANDIDATES);
    expect(fixture.received[0]).toBe('z-0');
    expect(fixture.received).not.toContain('z-over');
});

it('drops a new signal at the limit of all peers together, until one that is held ends', async () => {
    const fixture = createHeldSignalsFixture();
    fixture.hold('peer-0', 'first', { ttlMs: 1_000 });
    for (let index = 1; index < MAX_HELD_INBOUND_RTC_SIGNALS; index += 1) {
        expect(fixture.hold(`peer-${index}`, 'offer')).toBe('held');
    }
    expect(fixture.hold('z-peer', 'over')).toBe('over-limit');

    await vi.advanceTimersByTimeAsync(1_000);

    expect(fixture.hold('z-peer', 'after')).toBe('held');
});

it('drops a new signal past the bytes a session keeps in memory', () => {
    const fixture = createHeldSignalsFixture();
    const sdpCharacters = 60_000;
    let kept = 0;
    while (kept < MAX_HELD_INBOUND_RTC_SIGNALS && fixture.hold(`peer-${kept}`, 'offer', { sdpCharacters }) === 'held') {
        kept += 1;
    }

    // Each envelope is the description and up to 1,000 bytes around it.
    expect(kept).toBeLessThanOrEqual(Math.floor(AL_VOLATILE_SESSION_LIMITS.maxBytes / sdpCharacters));
    expect(kept).toBeGreaterThanOrEqual(Math.floor(AL_VOLATILE_SESSION_LIMITS.maxBytes / (sdpCharacters + 1_000)));
    expect(fixture.hold('z-peer', 'small')).toBe('held');
});

it('hands on nothing, and runs no timer, once the holds are closed', async () => {
    const fixture = createHeldSignalsFixture();
    fixture.hold('z-peer', 'z-1');
    fixture.admittedPeerIds.add('z-peer');

    fixture.holds.close();

    expect(fixture.hold('z-peer', 'z-2')).toBe('closed');
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(HELD_INBOUND_RTC_SIGNAL_RECHECK_MS);
    expect(fixture.received).toEqual([]);
});

function createHeldSignalsFixture(): HeldSignalsFixture {
    const admittedPeerIds = new Set<string>();
    const received: string[] = [];
    const holds = new HeldInboundRtcSignals({
        timers: createDefaultTimers(),
        readServerExpiryEpochMs: () => Date.now(),
        isAdmittedNow: ({ fromId }) => admittedPeerIds.has(fromId),
        receive: async ({ signal }) => {
            const offerId = signal.signalType === 'Offer' ? signal.offerId : signal.signalType;
            received.push(offerId);
            fixture.onReceive(offerId);
        }
    });
    const fixture: HeldSignalsFixture = {
        holds,
        admittedPeerIds,
        received,
        onReceive: () => {},
        hold: (peerId, offerId, options = {}) => holds.hold(toHeldSignal(peerId, offerId, options))
    };
    return fixture;
}

function toHeldSignal(
    senderId: string,
    offerId: string,
    { ttlMs = 30_000, sdpCharacters = 100 }: SignalOptions
): HeldInboundRtcSignals.Signal {
    const resource: QRtcSignalingMessage = {
        channel: 'RtcSignal',
        type: 'Signal',
        fromId: senderId,
        toId: SELF,
        sessionId: senderId,
        token: 'test-token',
        signalType: 'Offer',
        offerId,
        connectionGeneration: 1,
        payload: { description: { type: 'offer', sdp: 's'.repeat(sdpCharacters) }, candidate: null }
    };
    const envelope: ALMessage = newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId,
        route: newALEventRoute('rtc', SELF),
        toPeerId: SELF,
        typeId: 'rtc',
        resource,
        options: { ttlMs }
    });
    const signal = decodeRtcSignalingEnvelope(envelope).right;
    if (signal === undefined) {
        throw new Error('Expected an RTC signal');
    }
    return { envelope, signal };
}
