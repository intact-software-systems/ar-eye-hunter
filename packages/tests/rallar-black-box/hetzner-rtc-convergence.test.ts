import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';

import { createAuthenticationEntry } from '../../../apps/rallar-black-box/src/hetzner/create-authentication-entry.ts';
import { createRtcConvergenceEntry } from '../../../apps/rallar-black-box/src/hetzner/create-rtc-convergence-entry.ts';

async function exercise(count: 75 | 100, change: 'none' | 'stale' | 'layout' | 'peer' | 'queued') {
    vi.useFakeTimers({ now: 100_000 });
    onTestFinished(() => {
        vi.useRealTimers();
    });
    const sentAt: number[] = [];
    const runtime = createDefaultRallarBlackBoxTestRuntime({
        commandRunner(command, context) {
            const now = Date.now();
            switch (command.kind) {
                case 'http.request':
                case 'rtc.connect':
                case 'barrier':
                    return { status: 'ok' };
                case 'formation.readiness':
                    return {
                        status: 'ok',
                        value: {
                            readyAtEpochMs: now,
                            hasPendingLayout: false,
                            acceptedHeldSinceEpochMs: 0,
                            acceptedHeldForMs: now,
                            heldReshape: { reading: 'none', readAtEpochMs: now },
                            formation: { causalRevision: { groupRevision: 36, presenceRevision: 26 } }
                        }
                    };
                case 'rtc.send': {
                    const closing = sentAt.length > 0;
                    sentAt.push(now);
                    if (!closing || change !== 'stale') {
                        context.recordEvent({
                            kind: 'message',
                            connection: command.connection,
                            topic: 'rallar.browser.realtime.message',
                            payload: command.send
                        });
                    }
                    const version = closing && change === 'layout' ? 2 : 1;
                    const acceptedLayoutIdentity = { version, state: 'active', groupRevision: 36, presenceRevision: 26 };
                    const peerIds = closing ? ['b', change === 'peer' ? 'c' : 'a'] : ['a', 'b'];
                    const status = closing && change === 'queued' ? 'queued' : 'sent';
                    const results = peerIds.map((peerId) => ({ peerId, result: { status } }));
                    return { status: 'ok', value: { peerIds, results, selection: { room: { acceptedLayoutIdentity } } } };
                }
                default:
                    return undefined;
            }
        }
    });
    const entry = count === 75 ? createAuthenticationEntry('synchronized', 'convergence') : createRtcConvergenceEntry();
    const recipe = entry.manifest.recipes[0].recipe;
    const pending = runtime.run({ kind: 'recipe.run', recipe });
    await vi.runAllTimersAsync();
    return { result: await pending, sentAt, cache: runtime.state().resultCache };
}

describe.each([75, 100] as const)('%i agent convergence', (count) => {
    it('stops before RTC and attempts coordinated teardown when the membership barrier fails', async () => {
        const entry = count === 75 ? createAuthenticationEntry('staggered', 'convergence') : createRtcConvergenceEntry();
        const runtime = createDefaultRallarBlackBoxTestRuntime({
            commandRunner(command) {
                if (command.kind === 'barrier' && command.barrierId === 'members-ready') {
                    return { status: 'failed', error: { code: 'missing-member', message: 'A participant failed' } };
                }
                return { status: 'ok' };
            }
        });
        const result = await runtime.run({ kind: 'recipe.run', recipe: entry.manifest.recipes[0].recipe });
        const cache = runtime.state().resultCache;
        expect(result.ok).toBe(false);
        expect(cache['members-ready']).toMatchObject({ ok: false });
        expect(cache['convergence-connect']).toBeUndefined();
        expect(cache['outcomes-collected']).toMatchObject({ ok: true });
    });

    it('accepts fresh reciprocal controls across 30 seconds despite reordered neighbours', async () => {
        const { result, sentAt, cache } = await exercise(count, 'none');
        expect(result).toMatchObject({ ok: true });
        expect(sentAt[1] - sentAt[0]).toBeGreaterThanOrEqual(30_000);
        expect(cache['outcomes-collected']).toMatchObject({ ok: true });
    });

    it.each(
        [
            ['stale', 'closing-positive-control'],
            ['layout', 'same-layout'],
            ['peer', 'same-peers'],
            ['queued', 'closing-sent']
        ] as const
    )('rejects a %s closing observation', async (change, reason) => {
        const { result, cache } = await exercise(count, change);
        expect(result.ok).toBe(false);
        expect(cache[reason]).toMatchObject({ ok: false });
        expect(cache['outcomes-collected']).toMatchObject({ ok: true });
    });
});
