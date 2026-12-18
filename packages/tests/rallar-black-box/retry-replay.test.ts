import type { QRtcSignalingMessage } from '@shared/webrtc/qrtc-signaling-contracts.ts';
import { beforeEach, expect, it, vi } from 'vitest';

import { RetryReplay } from '../../../apps/rallar-black-box/scripts/postgres-observation/retry-replay.ts';

beforeEach(() => {
    vi.useFakeTimers({ now: 4000 });
    return () => {
        vi.useRealTimers();
    };
});

const envelope = { channel: 'RtcSignal', type: 'Signal', token: 'private-token' } as const;

function offer(offerId = 'private-original', connectionGeneration = 1000): QRtcSignalingMessage {
    return {
        ...envelope,
        fromId: 'private-a',
        sessionId: 'private-a',
        toId: 'private-b',
        signalType: 'Offer',
        offerId,
        connectionGeneration,
        payload: { description: { type: 'offer', sdp: 'private-sdp' }, candidate: null }
    };
}

function answer(offerId = 'private-original', connectionGeneration = 3000): QRtcSignalingMessage {
    return {
        ...envelope,
        fromId: 'private-b',
        sessionId: 'private-b',
        toId: 'private-a',
        signalType: 'Answer',
        offerId,
        connectionGeneration,
        payload: { description: { type: 'answer', sdp: 'private-sdp' }, candidate: null }
    };
}

it.each(['near', 'fresh'] as const)('selects one answer and releases the %s retry on the common answer deadline', async (mode) => {
    const replay = new RetryReplay(mode);
    replay.beforeSend(offer());
    expect(replay.beforeReceipt(answer())).toBe(true);
    expect(replay.beforeReceipt(answer())).toBe(false);
    expect(replay.snapshot()).toMatchObject({ retryOfferHold: null, retryAnswerHold: null });
    vi.setSystemTime(31000);
    const sending = replay.beforeSend(offer('private-retry', 31000));
    if (mode === 'fresh') {
        await vi.advanceTimersByTimeAsync(2999);
        expect(replay.snapshot()?.retryOfferHold).toBeNull();
        await vi.advanceTimersByTimeAsync(1);
    }
    await sending;
    const retryGeneration = mode === 'fresh' ? 34000 : 3000;
    const receipt = replay.beforeReceipt(answer('private-retry', retryGeneration));
    const released = mode === 'fresh' ? 34000 : 31000;
    await vi.advanceTimersByTimeAsync(38000 - released);
    expect(await receipt).toBe(false);
    const recorded = replay.snapshot();
    expect(recorded).toEqual({
        mode,
        firstOfferGeneration: 1000,
        firstAnswerGeneration: 3000,
        suppressedAtEpochMs: 4000,
        retryOfferGeneration: 31000,
        retryAnswerGeneration: retryGeneration,
        retryOfferHold: { startedAtEpochMs: 31000, releasedAtEpochMs: released, requestedMs: released - 31000, heldMs: released - 31000 },
        retryAnswerHold: { startedAtEpochMs: released, releasedAtEpochMs: 38000, requestedMs: 38000 - released, heldMs: 38000 - released }
    });
    expect(JSON.stringify(recorded)).not.toContain('private-');
    expect(replay.beforeReceipt(answer('private-retry', 40000))).toBe(false);
    expect(replay.snapshot()).toEqual(recorded);
});

it('requires matching endpoints, offer id and a newer retry generation', () => {
    const replay = new RetryReplay('fresh');
    expect(replay.beforeReceipt(answer())).toBe(false);
    replay.beforeSend(offer());
    expect(replay.beforeReceipt(answer('other'))).toBe(false);
    expect(replay.beforeReceipt({ ...answer(), toId: 'other' })).toBe(false);
    expect(replay.beforeReceipt({ ...answer(), fromId: 'other' })).toBe(false);
    expect(replay.beforeReceipt(answer())).toBe(true);
    replay.beforeSend({ ...offer('other', 31000), toId: 'other' });
    replay.beforeSend(offer('other', 1000));
    replay.beforeSend(offer('private-original', 31000));
    expect(replay.snapshot()?.retryOfferGeneration).toBeNull();
    expect(replay.beforeReceipt(answer('other'))).toBe(false);
});

it.each([[799, false], [800, true], [4500, true], [4501, false]] as const)('filters generation offset %i ms', (offset, selected) => {
    vi.setSystemTime(6000);
    const replay = new RetryReplay('near');
    replay.beforeSend(offer());
    expect(replay.beforeReceipt(answer('private-original', 1000 + offset))).toBe(selected);
});

it('does not suppress an answer already 25 seconds into the initial attempt', () => {
    const replay = new RetryReplay('near');
    replay.beforeSend(offer());
    vi.setSystemTime(26000);
    expect(replay.beforeReceipt(answer())).toBe(false);
    expect(replay.snapshot()).toBeNull();
});

it('rejects later offers on a route whose first answer was ineligible, while another route remains selectable', () => {
    const replay = new RetryReplay('near');
    replay.beforeSend(offer());
    expect(replay.beforeReceipt(answer('private-original', 1100))).toBe(false);
    replay.beforeSend(offer('later', 2000));
    expect(replay.beforeReceipt(answer('later', 3000))).toBe(false);
    replay.beforeSend({ ...offer('another'), toId: 'private-c' });
    expect(replay.beforeReceipt({ ...answer('another'), fromId: 'private-c' })).toBe(true);
});

it.each(
    [
        ['before', 31000, 32600],
        ['after', 31000, 33400],
        ['renewed', 33150, 33400]
    ] as const
)('releases the %s offer and answer relative to the first answering generation', async (mode, sent, released) => {
    const replay = new RetryReplay(mode);
    replay.beforeSend(offer());
    expect(replay.beforeReceipt(answer())).toBe(true);
    vi.setSystemTime(31000);
    const sending = replay.beforeSend(offer('retry', 31000));
    await vi.advanceTimersByTimeAsync(sent - 31000);
    expect(replay.snapshot()?.retryOfferHold?.releasedAtEpochMs).toBe(sent);
    await sending;
    const receipt = replay.beforeReceipt(answer('retry', mode === 'renewed' ? sent : 3000));
    await vi.advanceTimersByTimeAsync(released - sent - 1);
    expect(replay.snapshot()?.retryAnswerHold).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(replay.snapshot()?.retryAnswerHold?.releasedAtEpochMs).toBe(released);
    expect(await receipt).toBe(false);
});
