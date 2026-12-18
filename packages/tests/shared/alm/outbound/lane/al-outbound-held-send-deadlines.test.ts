import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALOutboundSettlementFact } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    ALOutboundHeldSendDeadlines,
    type ALOutboundHeldSend
} from '@shared/alm/outbound/lane/al-outbound-held-send-deadlines.ts';
import type { ALWorkOutcome } from '@shared/alm/work/al-work-queue-port.ts';
import { createDefaultTimers, type Timers } from '@shared/resilience/timers.ts';

function toHeldSend(msgId: string, deadlineAtMs: number, copy = 0): ALOutboundHeldSend {
    return {
        workKey: `work-${msgId}-${String(copy)}`,
        msgId,
        traceId: `trace-${msgId}`,
        corrId: `corr-${msgId}`,
        effectKind: 'send-prepared',
        deadlineAtMs
    };
}

interface CreateDeadlinesInput {
    readonly capacity: number;
    readonly ended?: ReadonlySet<string>;
    readonly timers?: Timers;
    readonly writeExpired?: (heldSend: ALOutboundHeldSend) => void;
}

/** Deadlines whose `expired` statements and diagnostics are collected by message id. */
function createDeadlines(input: CreateDeadlinesInput) {
    const stated: string[] = [];
    const diagnosed: string[] = [];
    const deadlines = new ALOutboundHeldSendDeadlines({
        timers: input.timers ?? createDefaultTimers(),
        capacity: input.capacity,
        isEnded: (msgId) => input.ended?.has(msgId) === true,
        writeExpired: (heldSend) => {
            input.writeExpired?.(heldSend);
            stated.push(heldSend.msgId);
        },
        writeDiagnostic: (heldSend) => diagnosed.push(heldSend.msgId)
    });
    return { deadlines, stated, diagnosed };
}

function toExpiredFact(msgId: string): ALOutboundSettlementFact {
    return { kind: 'expired', msgId, traceId: `trace-${msgId}`, detail: 'The message deadline passed before its attempt settled.' };
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('the held-send deadlines', () => {
    it('a hold past the bound is not stated and an earlier hold still is', async () => {
        const { deadlines, stated } = createDeadlines({ capacity: 1 });

        expect(deadlines.hold(toHeldSend('first', Date.now() + 100))).toBe('held');
        expect(deadlines.hold(toHeldSend('past-the-bound', Date.now() + 50))).toBe('full');
        await vi.advanceTimersByTimeAsync(200);

        expect(stated).toEqual(['first']);
    });

    it('states each held send once at its own deadline, earliest first', async () => {
        const { deadlines, stated } = createDeadlines({ capacity: 4 });
        deadlines.hold(toHeldSend('late', Date.now() + 200));
        deadlines.hold(toHeldSend('early', Date.now() + 100));

        await vi.advanceTimersByTimeAsync(99);
        expect(stated).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
        expect(stated).toEqual(['early']);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(stated).toEqual(['early', 'late']);
    });

    it('states a message whose copies are held once, with one diagnostic', async () => {
        const { deadlines, stated, diagnosed } = createDeadlines({ capacity: 4 });
        deadlines.hold(toHeldSend('copies', Date.now() + 100, 0));
        deadlines.hold(toHeldSend('copies', Date.now() + 100, 1));

        await vi.advanceTimersByTimeAsync(200);

        expect(stated).toEqual(['copies']);
        expect(diagnosed).toEqual(['copies']);
    });

    it('a row under an attempt at its deadline is not stated by the watch; the attempt\'s own expiry gets the diagnostic once', async () => {
        const { deadlines, stated, diagnosed } = createDeadlines({ capacity: 4 });
        const held = toHeldSend('in-flight', Date.now() + 100);
        deadlines.hold(held);
        const heldAttempt = deadlines.startAttempt(held.workKey);

        await vi.advanceTimersByTimeAsync(200);
        expect(stated).toEqual([]);
        expect(diagnosed).toEqual([]);

        deadlines.recordSettlement(toExpiredFact('in-flight'));
        deadlines.recordSettlement(toExpiredFact('in-flight'));
        heldAttempt.settle(held, { status: 'completed' });
        await vi.advanceTimersByTimeAsync(200);

        expect(stated).toEqual([]);
        expect(diagnosed).toEqual(['in-flight']);
    });

    it('an attempt that settles before the deadline ends the watch', async () => {
        const { deadlines, stated, diagnosed } = createDeadlines({ capacity: 4 });
        const held = toHeldSend('sent', Date.now() + 100);
        deadlines.hold(held);
        const heldAttempt = deadlines.startAttempt(held.workKey);
        heldAttempt.settle(held, { status: 'completed' });

        await vi.advanceTimersByTimeAsync(200);
        deadlines.recordSettlement(toExpiredFact('sent'));

        expect(stated).toEqual([]);
        expect(diagnosed).toEqual([]);
    });

    it.each(
        [
            ['not-ready', { status: 'not-ready', readyAtMs: 0 }],
            ['retry', { status: 'retry' }]
        ] as const
    )('a row an attempt released %s is watched to its deadline', async (_status, outcome) => {
        const { deadlines, stated, diagnosed } = createDeadlines({ capacity: 4 });
        const released = toHeldSend('released', Date.now() + 100);

        deadlines.startAttempt(released.workKey).settle(released, outcome);
        await vi.advanceTimersByTimeAsync(200);

        expect(stated).toEqual(['released']);
        expect(diagnosed).toEqual(['released']);
    });

    it('a retained attempt that settles not-ready is watched to its deadline', async () => {
        const { deadlines, stated } = createDeadlines({ capacity: 4 });
        const retained = toHeldSend('retained', Date.now() + 100);

        deadlines.startAttempt(retained.workKey).settle(retained, {
            status: 'retained',
            settled: Promise.resolve({ status: 'not-ready', readyAtMs: 0 })
        });
        await vi.advanceTimersByTimeAsync(200);

        expect(stated).toEqual(['retained']);
    });

    it.each(
        [
            ['not-ready', { status: 'not-ready', readyAtMs: 0 }],
            ['for a retry', { status: 'retry' }]
        ] as const
    )('a row whose lost claim released it %s is watched: stated at its deadline unless a next claim takes it', async (_status, outcome) => {
        const { deadlines, stated, diagnosed } = createDeadlines({ capacity: 4 });
        const unclaimed = toHeldSend('unclaimed', Date.now() + 100);
        const reclaimed = toHeldSend('reclaimed', Date.now() + 100);
        deadlines.hold(unclaimed);

        deadlines.startAttempt(unclaimed.workKey).settle(unclaimed, outcome);
        deadlines.startAttempt(reclaimed.workKey).settle(reclaimed, outcome);
        deadlines.startAttempt(reclaimed.workKey).settle(reclaimed, { status: 'completed' });
        await vi.advanceTimersByTimeAsync(200);

        expect({ stated, diagnosed }).toEqual({ stated: ['unclaimed'], diagnosed: ['unclaimed'] });
    });

    it('a lost claim settling past its deadline states its row at once', async () => {
        const { deadlines, stated } = createDeadlines({ capacity: 4 });
        const lapsed = toHeldSend('lapsed', Date.now() + 100);
        const attempt = deadlines.startAttempt(lapsed.workKey);

        await vi.advanceTimersByTimeAsync(200);
        attempt.settle(lapsed, { status: 'not-ready', readyAtMs: Date.now() });
        const beforeTimer = [...stated];
        await vi.advanceTimersByTimeAsync(0);

        expect({ beforeTimer, stated }).toEqual({ beforeTimer: [], stated: ['lapsed'] });
    });

    it('a lost claim that settles after a newer claim of its row started leaves the row to the newer claim', async () => {
        const { deadlines, stated } = createDeadlines({ capacity: 4 });
        const held = toHeldSend('newer', Date.now() + 100);
        const lost = deadlines.startAttempt(held.workKey);
        const newer = deadlines.startAttempt(held.workKey);

        lost.settle(held, { status: 'not-ready', readyAtMs: 0 });
        newer.settle(held, { status: 'completed' });
        await vi.advanceTimersByTimeAsync(200);

        expect(stated).toEqual([]);
    });

    it('a lost claim\'s retained attempt that answers late leaves the watch of a later attempt of its row in place', async () => {
        const { deadlines, stated } = createDeadlines({ capacity: 4 });
        const held = toHeldSend('later', Date.now() + 100);
        const lostAnswer = Promise.withResolvers<ALWorkOutcome>();
        deadlines.hold(held);
        deadlines.startAttempt(held.workKey).settle(held, {
            status: 'retained',
            settled: lostAnswer.promise
        });
        deadlines.startAttempt(held.workKey).settle(held, { status: 'retry' });
        const later = deadlines.startAttempt(held.workKey);

        lostAnswer.resolve({ status: 'not-ready', readyAtMs: 0 });
        await vi.advanceTimersByTimeAsync(0);
        later.settle(undefined, { status: 'retry' });
        await vi.advanceTimersByTimeAsync(200);

        expect(stated).toEqual(['later']);
    });

    it.each([
        { case: 'completed', expiredByNewer: false },
        { case: 'stated expired', expiredByNewer: true }
    ])('a lost claim that settles after a newer claim of its row $case states nothing more', async ({ expiredByNewer }) => {
        const { deadlines, stated, diagnosed } = createDeadlines({ capacity: 4 });
        const held = toHeldSend('newer-first', Date.now() + 100);
        const lost = deadlines.startAttempt(held.workKey);
        const newer = deadlines.startAttempt(held.workKey);

        if (expiredByNewer) {
            await vi.advanceTimersByTimeAsync(200);
            deadlines.recordSettlement(toExpiredFact('newer-first'));
        }
        newer.settle(held, { status: 'completed' });
        lost.settle(held, { status: 'not-ready', readyAtMs: 0 });
        await vi.advanceTimersByTimeAsync(400);

        expect({ stated, diagnosed }).toEqual({ stated: [], diagnosed: [] });
    });

    it('a newer claim of a watched row its lost claim took answers for it: past its deadline, decoding nothing, it is stated', async () => {
        const { deadlines, stated } = createDeadlines({ capacity: 4 });
        const held = toHeldSend('inherited', Date.now() + 100);
        deadlines.hold(held);
        const lost = deadlines.startAttempt(held.workKey);
        const newer = deadlines.startAttempt(held.workKey);

        lost.settle(held, { status: 'not-ready', readyAtMs: 0 });
        await vi.advanceTimersByTimeAsync(200);
        const beforeNewerEnds = [...stated];
        newer.settle(undefined, { status: 'completed' });

        expect({ beforeNewerEnds, stated }).toEqual({ beforeNewerEnds: [], stated: ['inherited'] });
    });

    it('a newer claim of a watched row its lost claim took keeps the statement made while the lost claim ran', async () => {
        const { deadlines, stated, diagnosed } = createDeadlines({ capacity: 4 });
        const held = toHeldSend('stated-once', Date.now() + 100, 0);
        const sibling = toHeldSend('stated-once', Date.now() + 100, 1);
        deadlines.hold(held);
        deadlines.hold(sibling);
        deadlines.startAttempt(held.workKey);

        await vi.advanceTimersByTimeAsync(200);
        deadlines.startAttempt(held.workKey).settle(undefined, { status: 'retry' });
        await vi.advanceTimersByTimeAsync(200);

        expect({ stated, diagnosed }).toEqual({ stated: ['stated-once'], diagnosed: ['stated-once'] });
    });

    it('a copy under an attempt when its message is stated is not watched again when that attempt ends', async () => {
        const { deadlines, stated, diagnosed } = createDeadlines({ capacity: 4 });
        const held = toHeldSend('stated', Date.now() + 100, 0);
        const inFlight = toHeldSend('stated', Date.now() + 100, 1);
        deadlines.hold(held);
        deadlines.hold(inFlight);
        const inFlightAttempt = deadlines.startAttempt(inFlight.workKey);

        await vi.advanceTimersByTimeAsync(200);
        deadlines.recordSettlement(toExpiredFact('stated'));
        inFlightAttempt.settle(inFlight, { status: 'not-ready', readyAtMs: 0 });
        await vi.advanceTimersByTimeAsync(200);

        expect(stated).toEqual(['stated']);
        expect(diagnosed).toEqual(['stated']);
    });

    it('a statement that throws is contained, and the next message is still stated', async () => {
        const logged = recordConsoleErrors();
        const { deadlines, stated } = createDeadlines({
            capacity: 4,
            writeExpired: (heldSend) => {
                if (heldSend.msgId === 'throws') {
                    throw new Error('sink failed');
                }
            }
        });
        deadlines.hold(toHeldSend('throws', Date.now() + 100));
        deadlines.hold(toHeldSend('next', Date.now() + 100));

        await vi.advanceTimersByTimeAsync(200);

        expect(stated).toEqual(['next']);
        expect(logged).toEqual([['AL outbound held-send deadline watch failed', new Error('sink failed')]]);
    });

    it('a retained attempt whose hold throws is contained', async () => {
        const logged = recordConsoleErrors();
        const timers = createDefaultTimers();
        const { deadlines } = createDeadlines({
            capacity: 4,
            timers: {
                nowMs: () => timers.nowMs(),
                schedule: () => {
                    throw new Error('clock closed');
                }
            }
        });
        const retained = toHeldSend('retained-throws', Date.now() + 100);

        deadlines.startAttempt(retained.workKey).settle(retained, {
            status: 'retained',
            settled: Promise.resolve({ status: 'not-ready', readyAtMs: 0 })
        });
        await vi.advanceTimersByTimeAsync(10);

        expect(logged).toEqual([['AL outbound held-send deadline watch failed', new Error('clock closed')]]);
    });

    it('a settle whose hold throws is contained', () => {
        const logged = recordConsoleErrors();
        const timers = createDefaultTimers();
        const { deadlines } = createDeadlines({
            capacity: 4,
            timers: {
                nowMs: () => timers.nowMs(),
                schedule: () => {
                    throw new Error('clock closed');
                }
            }
        });
        const released = toHeldSend('settle-throws', Date.now() + 100);

        deadlines.startAttempt(released.workKey).settle(released, { status: 'retry' });

        expect(logged).toEqual([['AL outbound held-send deadline watch failed', new Error('clock closed')]]);
    });

    it('a watched row whose attempt failed before its work decoded is watched again from its own hold', async () => {
        const { deadlines, stated, diagnosed } = createDeadlines({ capacity: 4 });
        const held = toHeldSend('thrown', Date.now() + 100);
        deadlines.hold(held);
        const heldAttempt = deadlines.startAttempt(held.workKey);

        heldAttempt.settle(undefined, { status: 'retry' });
        await vi.advanceTimersByTimeAsync(200);

        expect(stated).toEqual(['thrown']);
        expect(diagnosed).toEqual(['thrown']);
    });

    it('a watched row whose retry is then sent leaves nothing watched', async () => {
        const { deadlines, stated, diagnosed } = createDeadlines({ capacity: 4 });
        const held = toHeldSend('retried', Date.now() + 100);
        deadlines.hold(held);
        deadlines.startAttempt(held.workKey).settle(undefined, { status: 'retry' });
        deadlines.startAttempt(held.workKey).settle(held, { status: 'completed' });

        await vi.advanceTimersByTimeAsync(200);
        deadlines.recordSettlement(toExpiredFact('retried'));

        expect(stated).toEqual([]);
        expect(diagnosed).toEqual([]);
    });

    it('a retained attempt whose answer rejects is watched to its deadline', async () => {
        const { deadlines, stated, diagnosed } = createDeadlines({ capacity: 4 });
        const retained = toHeldSend('rejected', Date.now() + 100);

        deadlines.startAttempt(retained.workKey).settle(retained, {
            status: 'retained',
            settled: Promise.reject(new Error('commit failed'))
        });
        await vi.advanceTimersByTimeAsync(200);

        expect(stated).toEqual(['rejected']);
        expect(diagnosed).toEqual(['rejected']);
    });

    it('a watched row whose claim decodes nothing past its deadline is stated; one that decodes nothing before it is not', async () => {
        const { deadlines, stated, diagnosed } = createDeadlines({ capacity: 4 });
        const lapsed = toHeldSend('lapsed', Date.now() + 100);
        const early = toHeldSend('early', Date.now() + 1_000);
        deadlines.hold(lapsed);
        deadlines.hold(early);
        const lapsedAttempt = deadlines.startAttempt(lapsed.workKey);
        const earlyAttempt = deadlines.startAttempt(early.workKey);
        await vi.advanceTimersByTimeAsync(200);

        lapsedAttempt.settle(undefined, { status: 'completed' });
        earlyAttempt.settle(undefined, { status: 'completed' });
        await vi.advanceTimersByTimeAsync(2_000);

        expect(stated).toEqual(['lapsed']);
        expect(diagnosed).toEqual(['lapsed']);
    });

    it('an admission that answers the expired verdict on a watched row gets the diagnostic', async () => {
        const { deadlines, stated, diagnosed } = createDeadlines({ capacity: 4 });
        const held = toHeldSend('admission-expired', Date.now() + 100);
        deadlines.hold(held);
        const heldAttempt = deadlines.startAttempt(held.workKey);
        await vi.advanceTimersByTimeAsync(200);

        deadlines.recordSettlement({
            kind: 'admission',
            msgId: 'admission-expired',
            traceId: 'trace-admission-expired',
            verdict: { kind: 'expired', detail: 'The message deadline passed before its admission committed.' },
            trackedReceiptAlgo: 'none'
        });
        heldAttempt.settle(held, { status: 'completed' });

        expect(stated).toEqual([]);
        expect(diagnosed).toEqual(['admission-expired']);
    });

    it('a stalled clock does not re-arm the watch at the remaining delay over and over', async () => {
        const STALLED_AT_MS = Date.now();
        let clockReads = 0;
        const timers = createDefaultTimers();
        const { deadlines, stated } = createDeadlines({
            capacity: 4,
            timers: {
                nowMs: () => {
                    clockReads += 1;
                    return STALLED_AT_MS;
                },
                schedule: (run, delayMs) => timers.schedule(run, delayMs)
            }
        });
        deadlines.hold(toHeldSend('stalled', STALLED_AT_MS + 10));

        await vi.advanceTimersByTimeAsync(1_000);

        // At the remaining 10 ms the watch would pass about 100 times; doubling to a quarter second, about 10.
        expect(stated).toEqual([]);
        expect(clockReads).toBeLessThan(40);
    });

    it('a clock that stood still and moves again is stated within about as long as it stood still', async () => {
        let nowMs = Date.now();
        const timers = createDefaultTimers();
        const { deadlines, stated } = createDeadlines({
            capacity: 4,
            timers: { nowMs: () => nowMs, schedule: (run, delayMs) => timers.schedule(run, delayMs) }
        });
        deadlines.hold(toHeldSend('resumed', nowMs + 10));

        await vi.advanceTimersByTimeAsync(100);
        nowMs += 100;
        await vi.advanceTimersByTimeAsync(100);

        expect(stated).toEqual(['resumed']);
    });

    it('a clock that stood still for seconds and moves again is stated within a quarter second', async () => {
        let nowMs = Date.now();
        const timers = createDefaultTimers();
        const { deadlines, stated } = createDeadlines({
            capacity: 4,
            timers: { nowMs: () => nowMs, schedule: (run, delayMs) => timers.schedule(run, delayMs) }
        });
        deadlines.hold(toHeldSend('long-stall', nowMs + 10));

        await vi.advanceTimersByTimeAsync(3_000);
        nowMs += 3_000;
        await vi.advanceTimersByTimeAsync(250);

        expect(stated).toEqual(['long-stall']);
    });

    it('a hold whose row an attempt took and a hold of a message the page ended state nothing', async () => {
        const { deadlines, stated } = createDeadlines({ capacity: 4, ended: new Set(['ended']) });
        deadlines.hold(toHeldSend('released', Date.now() + 100));
        deadlines.hold(toHeldSend('ended', Date.now() + 100));

        deadlines.startAttempt('work-released-0');
        await vi.advanceTimersByTimeAsync(200);

        expect(stated).toEqual([]);
    });

    it('a hold of the same work replaces the earlier deadline', async () => {
        const { deadlines, stated } = createDeadlines({ capacity: 4 });
        deadlines.hold(toHeldSend('again', Date.now() + 100));
        deadlines.hold(toHeldSend('again', Date.now() + 300));

        await vi.advanceTimersByTimeAsync(200);
        expect(stated).toEqual([]);
        await vi.advanceTimersByTimeAsync(100);
        expect(stated).toEqual(['again']);
    });

    it('a disposed watch states nothing and holds nothing more', async () => {
        const { deadlines, stated } = createDeadlines({ capacity: 4 });
        deadlines.hold(toHeldSend('before', Date.now() + 100));

        deadlines.dispose();

        expect(deadlines.hold(toHeldSend('after', Date.now() + 100))).toBe('disposed');
        await vi.advanceTimersByTimeAsync(200);
        expect(stated).toEqual([]);
    });
});

function recordConsoleErrors(): [string, Error][] {
    const logged: [string, Error][] = [];
    vi.spyOn(console, 'error').mockImplementation((message: string, error: Error) => {
        logged.push([message, error]);
    });
    return logged;
}
