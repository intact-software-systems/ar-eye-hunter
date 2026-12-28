import { describe, expect, it } from 'vitest';

import { RtcPeerConnectionAttemptBudget } from '@shared/services/rtc-peer-connection-attempt-budget.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';

const POLICY: WebRtcConnectionService.PeerConnectionAttemptBudgetPolicy = {
    enabled: true,
    maxAttempts: 3,
    maxTotalDurationMs: 10_000,
    cooldownMs: 5_000
};

interface BudgetState {
    readonly name: string;
    readonly policy: WebRtcConnectionService.PeerConnectionAttemptBudgetPolicy;
    // Each entry is the clock advance before one consume of the peer.
    readonly consumeAfterMs: readonly number[];
    readonly finalAdvanceMs: number;
    readonly refused: boolean;
}

const STATES: readonly BudgetState[] = [
    { name: 'a disabled budget', policy: { ...POLICY, enabled: false }, consumeAfterMs: [0, 0, 0, 0], finalAdvanceMs: 0, refused: false },
    { name: 'a peer with no attempt', policy: POLICY, consumeAfterMs: [], finalAdvanceMs: 0, refused: false },
    { name: 'a peer under both limits', policy: POLICY, consumeAfterMs: [0, 100], finalAdvanceMs: 100, refused: false },
    { name: 'a peer at its attempt limit', policy: POLICY, consumeAfterMs: [0, 100, 100], finalAdvanceMs: 100, refused: true },
    { name: 'a peer past its total duration', policy: POLICY, consumeAfterMs: [0], finalAdvanceMs: 10_000, refused: true },
    { name: 'an exhausted peer cooling down', policy: POLICY, consumeAfterMs: [0, 0, 0, 0], finalAdvanceMs: 4_999, refused: true },
    { name: 'an exhausted peer whose cooldown ended', policy: POLICY, consumeAfterMs: [0, 0, 0, 0], finalAdvanceMs: 5_000, refused: false }
];

describe('RtcPeerConnectionAttemptBudget', () => {
    it.each(STATES)('wouldRefuse and consume agree for $name', (state) => {
        let nowEpochMs = 1_000;
        const budget = new RtcPeerConnectionAttemptBudget({
            nowEpochMs: () => nowEpochMs,
            readPolicy: () => state.policy,
            onExhausted: () => {}
        });
        for (const advanceMs of state.consumeAfterMs) {
            nowEpochMs += advanceMs;
            budget.consume('peer-a');
        }
        nowEpochMs += state.finalAdvanceMs;

        const wouldRefuse = budget.wouldRefuse('peer-a');
        const refusal = budget.consume('peer-a');

        expect(wouldRefuse).toBe(state.refused);
        expect(refusal !== undefined).toBe(state.refused);
    });

    it('lets the last attempt be prolonged until the total duration has passed', () => {
        let nowEpochMs = 1_000;
        const budget = new RtcPeerConnectionAttemptBudget({
            nowEpochMs: () => nowEpochMs,
            readPolicy: () => POLICY,
            onExhausted: () => {}
        });
        for (let attempt = 0; attempt < POLICY.maxAttempts; attempt++) {
            budget.consume('peer-a');
        }
        nowEpochMs += POLICY.maxTotalDurationMs - 1;
        expect(budget.hasTimeLeft('peer-a')).toBe(true);
        nowEpochMs += 1;
        expect(budget.hasTimeLeft('peer-a')).toBe(false);
    });

    describe('a peer nobody dials for a while', () => {
        interface QuietPeer {
            readonly name: string;
            readonly attempts: number;
            /** How long each attempt runs before it ends without a connection. */
            readonly attemptMs: number;
            /** The time without an attempt between two of them. */
            readonly betweenMs: number;
            /** The time without an attempt before the peer is wanted again. */
            readonly quietMs: number;
            readonly refused: boolean;
        }

        const QUIET_PEERS: readonly QuietPeer[] = [
            { name: 'one failed attempt, wanted again after a long quiet time', attempts: 1, attemptMs: 3_000, betweenMs: 0, quietMs: 60_000, refused: false },
            { name: 'every attempt failed, wanted again after a whole cooldown', attempts: 3, attemptMs: 1_000, betweenMs: 0, quietMs: 5_000, refused: false },
            { name: 'every attempt failed, wanted again before a whole cooldown', attempts: 3, attemptMs: 1_000, betweenMs: 0, quietMs: 4_999, refused: true },
            { name: 'tried without a stop past the total duration', attempts: 2, attemptMs: 5_000, betweenMs: 0, quietMs: 0, refused: true },
            { name: 'wanted on and off with less than a cooldown between', attempts: 2, attemptMs: 1_000, betweenMs: 4_500, quietMs: 4_500, refused: true }
        ];

        it.each(QUIET_PEERS)('$name: refused is $refused', (peer) => {
            let nowEpochMs = 1_000;
            const budget = new RtcPeerConnectionAttemptBudget({
                nowEpochMs: () => nowEpochMs,
                readPolicy: () => POLICY,
                onExhausted: () => {}
            });
            for (let attempt = 0; attempt < peer.attempts; attempt++) {
                nowEpochMs += attempt === 0 ? 0 : peer.betweenMs;
                budget.consume('peer-a');
                nowEpochMs += peer.attemptMs;
                budget.endAttempt('peer-a');
            }
            nowEpochMs += peer.quietMs;

            const wouldRefuse = budget.wouldRefuse('peer-a');
            const refusal = budget.consume('peer-a');

            expect(wouldRefuse).toBe(peer.refused);
            expect(refusal !== undefined).toBe(peer.refused);
            expect(budget.readPeer('peer-a')?.attempts).toBe(peer.refused ? peer.attempts : 1);
        });
    });
});
