import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { startDefaultBrowserServerClockSession } from '@shared-web/browser/connection/server-clock/start-default-browser-server-clock-session.ts';

/** Answers time reads `delayMs` late while the wall time since the start lies in [fromMs, untilMs). */
function stubTimeAnswers(delayMs: number, fromMs: number, untilMs: number): void {
    const startedAtMs = performance.now();
    vi.stubGlobal('fetch', async () => {
        const atMs = performance.now() - startedAtMs;
        const waitMs = atMs >= fromMs && atMs < untilMs ? delayMs : 40;
        await new Promise((resolve) => setTimeout(resolve, waitMs / 2));
        const serverNowEpochMs = Date.now();
        await new Promise((resolve) => setTimeout(resolve, waitMs / 2));
        return Response.json({ serverPeerId: 'server', serverNowEpochMs, build: null });
    });
}

function connect() {
    return startDefaultBrowserServerClockSession({
        baseUrl: 'https://test',
        readSocket: () => undefined,
        serverPeerId: 'server',
        signal: undefined,
        renewalDiagnostics: () => {},
        serverBuildSink: () => {}
    });
}

const WATCH_MS = 120_000;

describe('a server that answers clock requests slowly', () => {
    it.each([
        ['600 ms from the first connect', 600, 0, Infinity],
        ['1000 ms from the first connect', 1_000, 0, Infinity],
        ['3000 ms from the first connect', 3_000, 0, Infinity],
        ['600 ms once connected', 600, 5_000, Infinity],
        ['1000 ms once connected', 1_000, 5_000, Infinity],
        ['3000 ms once connected', 3_000, 5_000, Infinity],
        ['600 ms for 20 s', 600, 14_000, 34_000],
        ['1000 ms for 20 s', 1_000, 14_000, 34_000],
        ['3000 ms for 20 s', 3_000, 14_000, 34_000]
    ])('keeps the page connected with answers taking %s', async (name, delayMs, fromMs, untilMs) => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'performance'] });
        onTestFinished(() => {
            vi.useRealTimers();
            vi.unstubAllGlobals();
        });
        stubTimeAnswers(delayMs, fromMs, untilMs);
        const startedAtMs = performance.now();
        let endedAtMs: number | undefined;
        const outcome = connect().then(
            (session) => {
                session.signal.addEventListener('abort', () => endedAtMs = performance.now() - startedAtMs);
                if (session.signal.aborted) {
                    endedAtMs = performance.now() - startedAtMs;
                }
                return session;
            },
            (error: Error) => {
                endedAtMs = performance.now() - startedAtMs;
                return error;
            }
        );
        await vi.advanceTimersByTimeAsync(WATCH_MS);
        const settled = await outcome;
        const refused = settled instanceof Error;
        console.log(
            `TABLE ${name}: ${refused ? 'never connected' : 'connected'}; ended at ${endedAtMs?.toFixed(0) ?? '-'} ms; ` +
                `${refused ? settled.message : (settled.signal.reason as Error | undefined)?.message ?? 'still open'}`
        );
        if (!refused) {
            onTestFinished(() => settled.close());
        }
        expect(endedAtMs).toBeUndefined();
    });
});
