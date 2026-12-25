// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { startRejoinAfterSuspension, type RejoinAfterSuspension } from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import type { RallarWsLifecycleEvent, RallarWsLifecycleListener } from '@shared-web/browser/rallar-realtime-facade.ts';

const SUSPENDED = 'server-clock-ended: Browser page suspension invalidated its server clock.';
const RECONNECT_EXHAUSTED = 'reconnect-exhausted';

describe('the way back of a page the platform disconnected', () => {
    let visibility: DocumentVisibilityState;
    let online: boolean;
    let told: string[];
    let attempts: AbortSignal[];
    let results: (() => Promise<void>)[];
    let listeners: Set<RallarWsLifecycleListener>;
    let wayBack: RejoinAfterSuspension;

    beforeEach(() => {
        vi.useFakeTimers();
        visibility = 'visible';
        online = true;
        told = [];
        attempts = [];
        results = [];
        listeners = new Set();
        vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
        vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
        wayBack = startRejoinAfterSuspension({
            ws: {
                onLifecycle: (listener) => {
                    listeners.add(listener);
                    return () => listeners.delete(listener);
                }
            },
            suspended: () => told.push('suspended'),
            rejoin: async (signal) => {
                attempts.push(signal);
                await results.shift()?.();
            },
            failed: (error) => told.push(`failed: ${error.message}`)
        });
    });
    afterEach(() => {
        wayBack.stop();
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    async function disconnect(reason: string): Promise<void> {
        const event = { kind: 'disconnected', reason } as RallarWsLifecycleEvent;
        listeners.forEach((listener) => listener(event));
        await vi.advanceTimersByTimeAsync(0);
    }

    async function showPage(next: DocumentVisibilityState): Promise<void> {
        visibility = next;
        document.dispatchEvent(new Event('visibilitychange'));
        await vi.advanceTimersByTimeAsync(0);
    }

    it('waits until the page is both visible and online, then rejoins once', async () => {
        visibility = 'hidden';
        online = false;
        await disconnect(SUSPENDED);
        await vi.advanceTimersByTimeAsync(300_000);
        await showPage('visible');
        expect(told).toEqual(['suspended']);
        expect(attempts).toHaveLength(0);

        online = true;
        window.dispatchEvent(new Event('online'));
        await vi.advanceTimersByTimeAsync(60_000);
        expect(attempts).toHaveLength(1);
        expect(told).toEqual(['suspended']);
    });

    it.each(['connection-replaced', 'rallar-disconnect'])('leaves %s to the app', async (reason) => {
        await disconnect(reason);
        await showPage('hidden');
        await showPage('visible');
        await vi.advanceTimersByTimeAsync(60_000);

        expect(attempts).toHaveLength(0);
        expect(told).toEqual([]);
    });

    it('rejoins once when the page gave up reconnecting its socket', async () => {
        await disconnect(RECONNECT_EXHAUSTED);
        await vi.advanceTimersByTimeAsync(60_000);

        expect(told).toEqual(['suspended']);
        expect(attempts).toHaveLength(1);
    });

    it('tries again after a failed attempt', async () => {
        results = [() => Promise.reject(new Error('unreachable'))];
        await disconnect(SUSPENDED);
        expect(attempts).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(60_000);
        expect(attempts).toHaveLength(2);
        expect(told).toEqual(['suspended']);
    });

    it.each([50, 120, 300])('returns by itself after %i s without a server, though the browser says it is online', async (seconds) => {
        const endsAtMs = performance.now() + seconds * 1_000;
        results = Array.from({ length: 1_000 }, () => async () => {
            if (performance.now() < endsAtMs) {
                throw new TypeError('Failed to fetch');
            }
        });
        await disconnect(RECONNECT_EXHAUSTED);
        await vi.advanceTimersByTimeAsync(seconds * 1_000 - 1);
        expect(told).toEqual(['suspended']);
        const spent = attempts.length;

        await vi.advanceTimersByTimeAsync(10_000);
        expect(attempts).toHaveLength(spent + 1);
        expect(told).toEqual(['suspended']);
    });

    it.each([10, 60, 300])('spreads 100 pages that one server outage of %i s cut off together', async (seconds) => {
        const startedAtMs: number[] = [];
        const pages = Array.from({ length: 100 }, () =>
            startRejoinAfterSuspension({
                ws: { onLifecycle: () => () => undefined },
                suspended: () => undefined,
                rejoin: async () => {
                    startedAtMs.push(performance.now());
                    throw new TypeError('Failed to fetch');
                },
                failed: () => undefined
            }));
        pages.forEach((page) => page.resume());
        await vi.advanceTimersByTimeAsync(seconds * 1_000);
        const backAtMs = performance.now();
        await vi.advanceTimersByTimeAsync(8_000);
        pages.forEach((page) => page.stop());

        const perSecond = Array.from({ length: 8 }, (_, second) => startedAtMs.filter((atMs) => Math.floor((atMs - backAtMs) / 1_000) === second).length);
        expect(Math.max(...perSecond), JSON.stringify(perSecond)).toBeLessThanOrEqual(45);
    });

    it('states the last failure after 15 minutes of trying, and stays away', async () => {
        results = Array.from({ length: 1_000 }, () => () => Promise.reject(new Error('unreachable')));
        await disconnect(SUSPENDED);
        await vi.advanceTimersByTimeAsync(15 * 60_000 - 8_000);
        expect(told).toEqual(['suspended']);
        await vi.advanceTimersByTimeAsync(8_000);
        expect(told).toEqual(['suspended', 'failed: unreachable']);
        const spent = attempts.length;

        await showPage('hidden');
        await showPage('visible');
        await vi.advanceTimersByTimeAsync(60_000);
        expect(attempts).toHaveLength(spent);
    });

    it.each(['hidden', 'offline'])('starts the 15 minutes afresh after 20 minutes %s', async (away) => {
        results = Array.from({ length: 1_000 }, () => () => Promise.reject(new Error('unreachable')));
        await disconnect(SUSPENDED);
        await vi.advanceTimersByTimeAsync(14 * 60_000);
        online = away !== 'offline';
        await showPage(away === 'hidden' ? 'hidden' : 'visible');
        await vi.advanceTimersByTimeAsync(20 * 60_000);
        const spent = attempts.length;
        online = true;
        window.dispatchEvent(new Event('online'));
        await showPage('visible');
        expect(attempts).toHaveLength(spent + 1);
        await vi.advanceTimersByTimeAsync(14 * 60_000);

        expect(told).toEqual(['suspended']);
    });

    it.each(['while hidden within one wait', 'while visible'])('keeps trying after 20 minutes frozen %s', async (frozen) => {
        results = Array.from({ length: 1_000 }, () => () => Promise.reject(new Error('unreachable')));
        await disconnect(SUSPENDED);
        await vi.advanceTimersByTimeAsync(60_000);
        const readClock = performance.now.bind(performance);
        if (frozen === 'while visible') {
            vi.spyOn(performance, 'now').mockImplementation(() => readClock() + 20 * 60_000);
        }
        else {
            await showPage('hidden');
            vi.spyOn(performance, 'now').mockImplementation(() => readClock() + 20 * 60_000);
            await showPage('visible');
        }
        await vi.advanceTimersByTimeAsync(60_000);

        expect(told).toEqual(['suspended']);
    });

    it('starts with short waits again on a page shown after a long absence', async () => {
        results = Array.from({ length: 1_000 }, () => () => Promise.reject(new Error('unreachable')));
        await disconnect(SUSPENDED);
        await vi.advanceTimersByTimeAsync(60_000);
        await showPage('hidden');
        await vi.advanceTimersByTimeAsync(20 * 60_000);
        const spent = attempts.length;
        await showPage('visible');
        await vi.advanceTimersByTimeAsync(500);

        expect(attempts).toHaveLength(spent + 2);
    });

    it('spreads a first rate limit by up to a second, however long the outage before it was', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0);
        results = Array.from({ length: 10 }, () => () => Promise.reject(new Error('unreachable')));
        results.push(() => Promise.reject(toRefusal('10')));
        await disconnect(SUSPENDED);
        while (results.length > 1) {
            await vi.advanceTimersByTimeAsync(500);
        }
        vi.spyOn(Math, 'random').mockReturnValue(0.5);
        while (results.length > 0) {
            await vi.advanceTimersByTimeAsync(1);
        }
        await vi.advanceTimersByTimeAsync(10_499);
        expect(attempts).toHaveLength(11);
        await vi.advanceTimersByTimeAsync(1);
        expect(attempts).toHaveLength(12);
    });

    it('states a rate limit that asks for more than the 15 minutes at once', async () => {
        results = [() => Promise.reject(toRefusal('3600'))];
        await disconnect(SUSPENDED);

        expect(told).toEqual(['suspended', expect.stringContaining('failed: API PUT /join failed: 429')]);
    });

    it.each([
        { refusedAt: 'the attempt itself', toFailure: (refusal: ApiHttpError) => refusal },
        {
            refusedAt: 'a cause of its failure',
            toFailure: (refusal: ApiHttpError) => new Error('Not in.', { cause: new Error('Partly in.', { cause: refusal }) })
        }
    ])('waits as long as a rate limit at $refusedAt states, and up to a second more', async ({ toFailure }) => {
        vi.spyOn(Math, 'random').mockReturnValue(0.5);
        results = [() => Promise.reject(toFailure(toRefusal('3')))];
        await disconnect(SUSPENDED);

        await vi.advanceTimersByTimeAsync(3_499);
        expect(attempts).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(attempts).toHaveLength(2);
        expect(told).toEqual(['suspended']);
    });

    it('waits as long as a rate limit states when the page was hidden during that attempt', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0);
        results = [async () => {
            visibility = 'hidden';
            throw toRefusal('3');
        }];
        await disconnect(SUSPENDED);
        await showPage('visible');

        await vi.advanceTimersByTimeAsync(2_999);
        expect(attempts).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(attempts).toHaveLength(2);
    });

    it('waits as long as a rate limit states when the page is suspended again meanwhile', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0);
        results = [() => Promise.reject(toRefusal('30'))];
        await disconnect(SUSPENDED);
        await vi.advanceTimersByTimeAsync(1_000);
        await disconnect(SUSPENDED);

        await vi.advanceTimersByTimeAsync(28_999);
        expect(attempts).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(attempts).toHaveLength(2);
    });

    it('tries at once when its player asks for it, whatever a rate limit states', async () => {
        results = [() => Promise.reject(toRefusal('30'))];
        await disconnect(SUSPENDED);
        wayBack.resume();
        await vi.advanceTimersByTimeAsync(0);

        expect(attempts).toHaveLength(2);
    });

    it('adds no more to a stated wait for attempts the page was hidden during', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0.5);
        results = Array.from({ length: 5 }, () => async () => {
            visibility = 'hidden';
            throw new Error('Cannot calibrate a hidden browser connection.');
        });
        results.push(() => Promise.reject(toRefusal('3')));
        await disconnect(SUSPENDED);
        for (let index = 0; index < 5; index += 1) {
            await showPage('visible');
        }
        expect(attempts).toHaveLength(6);

        await vi.advanceTimersByTimeAsync(3_499);
        expect(attempts).toHaveLength(6);
        await vi.advanceTimersByTimeAsync(1);
        expect(attempts).toHaveLength(7);
    });

    it('spends no attempt on one the page was hidden during', async () => {
        results = Array.from({ length: 10 }, () => async () => {
            visibility = 'hidden';
            throw new Error('Cannot calibrate a hidden browser connection.');
        });
        await disconnect(SUSPENDED);
        for (let index = 0; index < 10; index += 1) {
            await showPage('visible');
        }

        expect(attempts).toHaveLength(11);
        expect(told).toEqual(['suspended']);
    });

    it.each([401, 403, 404])('stops at an answer of %i, which another attempt cannot change', async (status) => {
        results = [() => Promise.reject(new ApiHttpError('GET', '/groups/arena', status, 'refused'))];
        await disconnect(SUSPENDED);
        await vi.advanceTimersByTimeAsync(60_000);

        expect(attempts).toHaveLength(1);
        expect(told).toEqual(['suspended', expect.stringContaining(`failed: API GET /groups/arena failed: ${status}`)]);
    });

    it('stops at a final answer that is a cause of the failure', async () => {
        const refusal = new ApiHttpError('GET', '/groups/arena', 403, 'refused');
        results = [() => Promise.reject(new Error('Partly in.', { cause: refusal }))];
        await disconnect(SUSPENDED);
        await vi.advanceTimersByTimeAsync(60_000);

        expect(attempts).toHaveLength(1);
        expect(told).toEqual(['suspended', 'failed: Partly in.']);
    });

    it('attempts nothing when it is stopped at once', async () => {
        wayBack.resume();
        wayBack.stop();
        await vi.advanceTimersByTimeAsync(60_000);

        expect(attempts).toHaveLength(0);
    });

    it('attempts nothing when another tab takes the connection at once', async () => {
        void disconnect(SUSPENDED);
        await disconnect('connection-replaced');
        await vi.advanceTimersByTimeAsync(60_000);

        expect(attempts).toHaveLength(0);
    });

    it('ends an attempt when another tab takes the connection during it', async () => {
        const attempt = Promise.withResolvers<void>();
        results = [() => attempt.promise];
        await disconnect(SUSPENDED);
        await disconnect('connection-replaced');
        expect(attempts[0]?.aborted).toBe(true);

        attempt.reject(new Error('replaced'));
        await vi.advanceTimersByTimeAsync(60_000);
        expect(attempts).toHaveLength(1);
        expect(told).toEqual(['suspended']);
    });

    it('replaces an attempt whose own connection was suspended', async () => {
        results = [() => new Promise<never>(() => undefined)];
        await disconnect(SUSPENDED);
        visibility = 'hidden';
        await disconnect(SUSPENDED);
        expect(attempts.map((signal) => signal.aborted)).toEqual([true]);

        await showPage('visible');
        expect(attempts.map((signal) => signal.aborted)).toEqual([true, false]);
    });

    it('replaces an attempt whose own connection gave up reconnecting', async () => {
        results = [() => new Promise<never>(() => undefined)];
        await disconnect(SUSPENDED);
        await disconnect(RECONNECT_EXHAUSTED);

        expect(attempts.map((signal) => signal.aborted)).toEqual([true, false]);
    });

    it('gives up an attempt that never ends, and tries again', async () => {
        vi.spyOn(Math, 'random').mockReturnValue(0);
        results = [() => new Promise<never>(() => undefined)];
        await disconnect(SUSPENDED);
        await vi.advanceTimersByTimeAsync(30_499);
        expect(attempts.map((signal) => signal.aborted)).toEqual([true]);
        await vi.advanceTimersByTimeAsync(1);

        expect(attempts.map((signal) => signal.aborted)).toEqual([true, false]);
        expect(told).toEqual(['suspended']);
    });

    it('brings back a page whose connect failed because it was hidden, which no event tells', async () => {
        visibility = 'hidden';
        wayBack.resume();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(told).toEqual(['suspended']);
        expect(attempts).toHaveLength(0);

        await showPage('visible');
        expect(attempts).toHaveLength(1);
    });

    it('does nothing more once stopped', async () => {
        visibility = 'hidden';
        await disconnect(SUSPENDED);
        wayBack.stop();
        await showPage('visible');
        await disconnect(SUSPENDED);

        expect(attempts).toHaveLength(0);
        expect(told).toEqual(['suspended']);
    });
});

function toRefusal(retryAfter: string): ApiHttpError {
    return new ApiHttpError('PUT', '/join', 429, 'too many', new Headers({ 'Retry-After': retryAfter }));
}
