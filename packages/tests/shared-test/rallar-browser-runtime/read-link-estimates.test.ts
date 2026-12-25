import { beforeEach, expect, it } from 'vitest';

import type { ALOutboundLinkEstimates } from '@shared/alm/outbound/link-estimate/al-outbound-link-estimates.ts';

import { facade, loadRuntime, resetFacade } from './browser-rallar-runtime-test-harness.ts';

const NO_LOSS = { firstAttemptCompletions: 0, retransmittedMessages: 0, receiptExhaustedMessages: 0, retransmittedShare: undefined };
const NO_BACKPRESSURE = { firstSends: 0, deferredFirstSends: 0, deferredShare: undefined };

const FIGURES: ALOutboundLinkEstimates.Figures = {
    rtc: {
        receiptLatency: [{ mode: 'receiver', peerId: 'peer-1', meanMs: 41.5, variationMs: 6, sampleCount: 30, lastSampleAgeMs: 900 }],
        loss: NO_LOSS,
        backpressure: NO_BACKPRESSURE
    },
    ws: {
        receiptLatency: { hop: undefined, subtree: undefined, receiver: undefined, leader: undefined },
        firstAnswerLatency: undefined,
        loss: NO_LOSS,
        backpressure: NO_BACKPRESSURE
    },
    openMessages: 1,
    evictedOpenMessages: 0,
    unrecordedSamples: 0
};

beforeEach(() => {
    resetFacade();
    facade.behavior.readLinkEstimateDiagnostics.mockReturnValue(FIGURES);
});

it('answers the link estimates of a connected page as the product states them', async () => {
    const runtime = await loadRuntime();

    await expect(runtime.readLinkEstimates()).resolves.toEqual(FIGURES);
});

it('answers nothing for a page that is not connected, and not the figures of its last connect', async () => {
    const runtime = await loadRuntime();
    facade.behavior.isConnected.mockReturnValue(false);

    await expect(runtime.readLinkEstimates()).resolves.toBeUndefined();
});
