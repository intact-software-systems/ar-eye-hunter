import { createRelicGame, toPublicRelicSnapshot } from '@ar-eye-hunter/relic-hunters/mod.ts';
import { describe, expect, it } from 'vitest';
import { RelicCommandRefusedError } from '../src/game/api.ts';
import { toFailedRelicCommandPhase, toRelicCommandPhase } from '../src/game/to-relic-command-phase.ts';

describe('what the hunter sees after a command (D57 as applied, D72)', () => {
    it('reads an acknowledged WS command as ready; its snapshot arrives on the snapshot channel', () => {
        expect(
            toRelicCommandPhase({
                transport: 'ws',
                delivery: { state: 'acknowledged', reason: undefined, unanswered: false }
            }, true)
        ).toEqual({
            phase: 'ready',
            patch: {
                snapshotReady: true,
                commandTransport: 'ws',
                lastCommandDelivery: 'acknowledged',
                lastError: undefined
            },
            error: undefined
        });
    });

    // A server-addressed command tracks the server as its expected peer, so the server's pre-admission refusal ends
    // that receipt row: the handle reads `failed` with the receipt-exhausted detail, never C3's `rejected` fact.
    it('reads a WS command the server did not confirm as degraded, naming its state and reason', () => {
        const phase = toRelicCommandPhase({
            transport: 'ws',
            delivery: {
                state: 'failed',
                reason: 'Hop default-qbox-server refused the message: unauthorized.',
                unanswered: false
            }
        }, true);

        expect(phase.phase).toBe('degraded');
        expect(phase.error).toBe(
            'The server did not confirm the command (failed): Hop default-qbox-server refused the message: unauthorized.'
        );
        expect(phase.patch).toMatchObject({
            commandTransport: 'ws',
            lastCommandDelivery: 'failed',
            lastError: phase.error
        });
    });

    it.each(
        [
            ['failed', 'The receipt ran out of retries after 3 of 3.'],
            ['expired', 'The deadline elapsed before a terminal settlement.']
        ] as const
    )('says what to do after a command that %s unanswered, and keeps the reason for the diagnostics', (state, reason) => {
        const phase = toRelicCommandPhase({ transport: 'ws', delivery: { state, reason, unanswered: true } }, true);

        expect(phase.error).toBe(
            'The server did not confirm the command. If the game is being updated, wait a minute, then reload the page.'
        );
        expect(phase.phase).toBe('degraded');
        expect(phase.patch.lastError).toBe(`The server did not confirm the command (${state}): ${reason}`);
    });

    it('keeps the REST reply\'s reading while REST is the fallback', () => {
        const snapshot = toPublicRelicSnapshot(
            createRelicGame('room-1', 'room-1', 1_700_000_000_000)
        );

        expect(toRelicCommandPhase({ transport: 'rest', operation: 'command', snapshot }, true)).toMatchObject({
            phase: 'ready',
            patch: { commandTransport: 'rest', lastError: undefined },
            error: undefined
        });
        expect(toRelicCommandPhase({ transport: 'rest', operation: 'command', snapshot: undefined }, false))
            .toMatchObject({
                phase: 'degraded',
                patch: { lastError: 'No relic snapshot returned for command.' }
            });
    });

    it.each(
        [
            ['rule-refused', 'refused', 'ready'],
            ['active-membership-required', 'failed', 'degraded'],
            ['room-unavailable', 'failed', 'degraded'],
            ['invalid-session', 'failed', 'degraded']
        ] as const
    )('reads a command the server ended with %s as %s', (code, result, phase) => {
        const snapshot = toPublicRelicSnapshot(createRelicGame('room-1', 'room-1', 1_700_000_000_000));

        expect(toFailedRelicCommandPhase('submit-action', new RelicCommandRefusedError(code, 'The server said no.'), snapshot))
            .toEqual({ phase, patch: { lastError: 'The server said no.' }, error: 'The server said no.', result });
    });

    it.each(
        [
            { phase: 'planning', result: 'accepted', error: undefined },
            { phase: 'review', result: 'refused', error: 'There is no review to continue.' }
        ] as const
    )('reads a refused "continue review" as $result while the page shows $phase', ({ phase, result, error }) => {
        const snapshot = { ...toPublicRelicSnapshot(createRelicGame('game', 'expedition', 1_000)), phase };
        const refusal = new RelicCommandRefusedError('rule-refused', 'There is no review to continue.');
        expect(toFailedRelicCommandPhase('continue-review', refusal, snapshot)).toMatchObject({ phase: 'ready', result, error });
    });
});
