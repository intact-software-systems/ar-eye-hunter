import { describe, expect, it } from 'vitest';

import type { rallar } from '@shared-web/browser/rallar.ts';

import {
    EDGE_TRIAL_CACHED_TYPE_ID,
    type EdgeTrialCacheCounts
} from '../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import type { EdgeCachedFrame } from '../../../../../tests/playwright/alm/edge-reliable-rtc/ledger/edge-relay-cache.ts';
import { EdgeCacheExchange } from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/edge-cache-exchange.ts';

interface Payload {
    readonly text: string;
}

type AnswerListener = (
    answer: { readonly frames: readonly EdgeCachedFrame<Payload>[]; },
    message: { readonly senderId: string; }
) => void;

describe('a page that borrows from its neighbour\'s cache', () => {
    it('takes a frame up to the deadline of its message and not after, as the carrier does', () => {
        const page = startBorrower(30_000);

        page.receiveAnswer({ frames: [toFrame(1, 30_001), toFrame(2, 30_000)] }, { senderId: 'neighbour' });

        expect(page.accepted).toEqual([1]);
    });
});

function startBorrower(nowMs: number) {
    const accepted: number[] = [];
    const listeners = new Map<string, AnswerListener>();
    const messages = {
        room: ({ typeId }: { readonly typeId: string; }) => ({
            onRtc: (listener: AnswerListener) => listeners.set(typeId, listener)
        })
    };
    const counts: EdgeTrialCacheCounts = {
        gapRequests: 0,
        newNeighbourRequests: 0,
        misses: { 'nothing-missing': 0, 'not-held': 0, 'held-for-others': 0 },
        lentFrames: 0,
        doubleRepairs: 0,
        peakBytes: 0
    };
    new EdgeCacheExchange<Payload>({
        messages: messages as unknown as typeof rallar.messages,
        nowMs: () => nowMs,
        selfSessionId: 'self',
        roomId: 'room',
        readNeighbourIds: () => ['neighbour'],
        readStatements: () => [],
        acceptFrame: ({ stamp }) => {
            accepted.push(stamp.position);
            return 'first';
        },
        observeFrame: () => undefined,
        reportFailure: (error) => {
            throw error;
        },
        counts,
        forgetShare: 0,
        exchangeTtlMs: 4_000
    }, { maxAgeMs: 30_000, maxBytes: 1_000, maxFramesPerAnswer: 10 }).start();
    return { accepted, receiveAnswer: listeners.get(EDGE_TRIAL_CACHED_TYPE_ID)! };
}

function toFrame(position: number, expiresAtMs: number): EdgeCachedFrame<Payload> {
    return {
        stamp: { senderId: 'a', stream: 's', position, lowestOpenPosition: 1 },
        payload: { text: `m${position}` },
        audience: ['self'],
        expiresAtMs
    };
}
