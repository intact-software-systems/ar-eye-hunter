import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { BrowserServerClockSession } from '@shared-web/browser/connection/server-clock/browser-server-clock-session.ts';
import { startDefaultBrowserServerClockSession } from '@shared-web/browser/connection/server-clock/start-default-browser-server-clock-session.ts';

const MINUTE_MS = 60_000;
const FAST_ANSWER_MS = 40;
const MAX_UNCERTAINTY_MS = 1_000;
/** Answers in a row that a page drawing 2 to 3 frames a second got: most over 500 ms, some over the limit. */
const BUSY_PAGE_ANSWERS_MS = [707, 539, 1_214, 1_220, 556, 850, 3_264, 610, 732, 4_846, 580, 8_102, 690, 523];

type AnswerDelay = (sinceStartMs: number) => number;

/** How long a request takes to reach the server, and how long its answer takes to come back. */
interface AnswerLegs {
    readonly requestMs: number;
    readonly replyMs: number;
}

/** The server reads its time half way through each answer's delay. */
function stubTimeAnswers(readDelayMs: AnswerDelay): void {
    stubTimeAnswerLegs((sinceStartMs) => {
        const legMs = readDelayMs(sinceStartMs) / 2;
        return { requestMs: legMs, replyMs: legMs };
    });
}

function stubTimeAnswerLegs(readLegs: (sinceStartMs: number) => AnswerLegs): void {
    const startedAtMs = performance.now();
    vi.stubGlobal('fetch', async () => {
        const { requestMs, replyMs } = readLegs(performance.now() - startedAtMs);
        await new Promise((resolve) => setTimeout(resolve, requestMs));
        const serverNowEpochMs = Date.now();
        await new Promise((resolve) => setTimeout(resolve, replyMs));
        return Response.json({ serverPeerId: 'server', serverNowEpochMs, build: null });
    });
}

async function connect(): Promise<BrowserServerClockSession | Error> {
    const pending = startDefaultBrowserServerClockSession({
        baseUrl: 'https://test',
        readSocket: () => undefined,
        dropSilentSocket: () => {},
        serverPeerId: 'server',
        signal: undefined,
        renewalDiagnostics: () => {},
        serverBuildSink: () => {}
    }).catch((error: Error) => error);
    await vi.advanceTimersByTimeAsync(20_000);
    return await pending;
}

async function connectSession(): Promise<BrowserServerClockSession> {
    const session = await connect();
    if (session instanceof Error) {
        throw session;
    }
    onTestFinished(() => session.close());
    return session;
}

/** Runs until the clock ends or `untilMs`, checking each second that the server's true time is inside the window. */
async function watchClock(session: BrowserServerClockSession, untilMs: number): Promise<number | undefined> {
    for (let atMs = 20_000; atMs < untilMs; atMs += 1_000) {
        await vi.advanceTimersByTimeAsync(1_000);
        const window = session.readWindow().right;
        if (window === undefined) {
            return atMs;
        }
        expect(window.earliestEpochMs).toBeLessThanOrEqual(Date.now());
        expect(window.latestEpochMs).toBeGreaterThanOrEqual(Date.now());
        expect(window.latestEpochMs - window.earliestEpochMs).toBeLessThanOrEqual(MAX_UNCERTAINTY_MS);
    }
    return undefined;
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'performance'] });
    onTestFinished(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });
});

describe('a server that answers clock requests slowly', () => {
    it.each<[string, AnswerDelay]>([
        ['600 ms from the first connect', () => 600],
        ['900 ms from the first connect', () => 900],
        ['600 ms once connected', (atMs) => atMs < 5_000 ? FAST_ANSWER_MS : 600],
        ['900 ms once connected', (atMs) => atMs < 5_000 ? FAST_ANSWER_MS : 900],
        ['3000 ms for 20 s', (atMs) => atMs >= 14_000 && atMs < 34_000 ? 3_000 : FAST_ANSWER_MS],
        ['3000 ms for 4 minutes', (atMs) => atMs >= 14_000 && atMs < 4 * MINUTE_MS ? 3_000 : FAST_ANSWER_MS]
    ])('keeps the page connected with answers taking %s', async (_name, readDelayMs) => {
        stubTimeAnswers(readDelayMs);

        expect(await watchClock(await connectSession(), 30 * MINUTE_MS)).toBeUndefined();
    });

    it('keeps a busy page connected whose slow answers include some over the limit', async () => {
        let answers = 0;
        stubTimeAnswers(() => BUSY_PAGE_ANSWERS_MS[answers++ % BUSY_PAGE_ANSWERS_MS.length]!);

        expect(await watchClock(await connectSession(), 30 * MINUTE_MS)).toBeUndefined();
    });

    it('refuses a connect whose every answer is less certain than the limit', async () => {
        stubTimeAnswers(() => 3_000);

        expect(await connect()).toBeInstanceOf(Error);
    });

    it('ends the clock once the reading it holds has grown less certain than the limit', async () => {
        stubTimeAnswers((atMs) => atMs < 5_000 ? FAST_ANSWER_MS : 3_000);
        const session = await connectSession();

        const endedAtMs = await watchClock(session, 30 * MINUTE_MS);

        // 0.1% drift each way uses up what the 40 ms answer left of the limit after about 8 minutes.
        expect(endedAtMs).toBeGreaterThan(7 * MINUTE_MS);
        expect(endedAtMs).toBeLessThan(9 * MINUTE_MS);
        expect((session.signal.reason as Error).message).toBe('Remote clock observation has expired.');
    });

    it('does not trade a certain reading for a less certain one', async () => {
        stubTimeAnswers((atMs) => atMs < 5_000 ? FAST_ANSWER_MS : 900);
        const session = await connectSession();

        // Four renewals later the first reading has widened by 120 ms at most; a 900 ms answer is far wider.
        await vi.advanceTimersByTimeAsync(MINUTE_MS);

        const window = session.readWindow().right!;
        expect(window.latestEpochMs - window.earliestEpochMs).toBeLessThan(300);
    });

    it.each<[string, AnswerLegs, AnswerLegs]>([
        ['request, then the reply', { requestMs: 900, replyMs: 0 }, { requestMs: 0, replyMs: 500 }],
        ['reply, then the request', { requestMs: 0, replyMs: 900 }, { requestMs: 500, replyMs: 0 }]
    ])('keeps the better bound of each answer when the slow leg is the %s', async (_name, first, later) => {
        stubTimeAnswerLegs((atMs) => atMs < 25_000 ? first : later);
        const session = await connectSession();
        let previous = session.readWindow().right!;

        for (let step = 0; step < 300; step += 1) {
            await vi.advanceTimersByTimeAsync(100);
            const window = session.readWindow().right!;
            expect(window.earliestEpochMs).toBeGreaterThanOrEqual(previous.earliestEpochMs);
            expect(window.earliestEpochMs).toBeLessThanOrEqual(Date.now());
            expect(window.latestEpochMs).toBeGreaterThanOrEqual(Date.now());
            previous = window;
        }

        // One answer bounds the time from below, the other from above: only drift is left between them.
        expect(previous.latestEpochMs - previous.earliestEpochMs).toBeLessThan(100);
    });

    it('measures the limit on what both answers allow, not on either answer', async () => {
        stubTimeAnswerLegs((atMs) => {
            if (atMs < 5_000) {
                return { requestMs: 900, replyMs: 0 };
            }
            return atMs < 25_000 ? { requestMs: 0, replyMs: 900 } : { requestMs: 1_500, replyMs: 1_500 };
        });
        const session = await connectSession();

        const endedAtMs = await watchClock(session, 30 * MINUTE_MS);

        // Drift alone uses up the limit after about 8 minutes; either answer alone would have lasted under a minute.
        expect(endedAtMs).toBeGreaterThan(7 * MINUTE_MS);
        expect(endedAtMs).toBeLessThan(9 * MINUTE_MS);
        expect((session.signal.reason as Error).message).toBe('Remote clock observation has expired.');
    });
});

/** A sleeping device stops the page's monotonic time and timers; its wall time goes on. */
function sleepDevice(durationMs: number): void {
    vi.setSystemTime(Date.now() + durationMs);
}

describe('a device that slept', () => {
    it.each([300, 700])('keeps the true time inside the window after %i ms of sleep', async (sleptMs) => {
        stubTimeAnswers(() => FAST_ANSWER_MS);
        const session = await connectSession();

        sleepDevice(sleptMs);

        const window = session.readWindow().right!;
        expect(window.earliestEpochMs).toBeLessThanOrEqual(Date.now());
        expect(window.latestEpochMs).toBeGreaterThanOrEqual(Date.now());
    });

    it.each([1_500, 60 * MINUTE_MS])('does not use a reading from before %i ms of sleep', async (sleptMs) => {
        stubTimeAnswers(() => FAST_ANSWER_MS);
        const session = await connectSession();

        sleepDevice(sleptMs);

        expect(session.readWindow().right).toBeUndefined();
        expect((session.signal.reason as Error).message).toBe('Remote clock observation has expired.');
    });

    it('does not use a reading whose own answer slept', async () => {
        let requests = 0;
        vi.stubGlobal('fetch', async () => {
            const serverNowEpochMs = Date.now();
            if (++requests === 1) {
                sleepDevice(60 * MINUTE_MS);
            }
            return Response.json({ serverPeerId: 'server', serverNowEpochMs, build: null });
        });

        const session = await connectSession();

        expect(requests).toBeGreaterThan(1);
        expect(session.readWindow().right!.latestEpochMs).toBeGreaterThanOrEqual(Date.now());
    });

    it('keeps the clock when the device time is set back', async () => {
        stubTimeAnswers(() => FAST_ANSWER_MS);
        const session = await connectSession();
        const before = session.readWindow().right;

        sleepDevice(-60 * MINUTE_MS);

        expect(session.readWindow().right).toEqual(before);
    });

    it('does not use a reading from before a sleep that followed a device time set back', async () => {
        stubTimeAnswers(() => FAST_ANSWER_MS);
        const session = await connectSession();
        sleepDevice(-60 * MINUTE_MS);
        expect(session.readWindow().right).toBeDefined();

        sleepDevice(30 * MINUTE_MS);

        expect(session.readWindow().right).toBeUndefined();
        expect((session.signal.reason as Error).message).toBe('Remote clock observation has expired.');
    });
});
