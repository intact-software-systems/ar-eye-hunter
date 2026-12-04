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
        deadlines.startAttempt(held.workKey);

        await vi.advanceTimersByTimeAsync(200);
        expect(stated).toEqual([]);
        expect(diagnosed).toEqual([]);

        deadlines.recordSettlement(toExpiredFact('in-flight'));
        deadlines.recordSettlement(toExpiredFact('in-flight'));
        deadlines.settleAttempt(held.workKey, held, { status: 'completed' });
        await vi.advanceTimersByTimeAsync(200);

        expect(stated).toEqual([]);
        expect(diagnosed).toEqual(['in-flight']);
    });

    it('an attempt that settles before the deadline ends the watch', async () => {
        const { deadlines, stated, diagnosed } = createDeadlines({ capacity: 4 });
        const held = toHeldSend('sent', Date.now() + 100);
        deadlines.hold(held);
        deadlines.startAttempt(held.workKey);
        deadlines.settleAttempt(held.workKey, held, { status: 'completed' });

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

        deadlines.settleAttempt(released.workKey, released, outcome);
        await vi.advanceTimersByTimeAsync(200);

        expect(stated).toEqual(['released']);
        expect(diagnosed).toEqual(['released']);
    });

    it('a retained attempt that settles not-ready is watched to its deadline', async () => {
        const { deadlines, stated } = createDeadlines({ capacity: 4 });
        const retained = toHeldSend('retained', Date.now() + 100);

        deadlines.settleAttempt(retained.workKey, retained, {
            status: 'retained',
            settled: Promise.resolve({ status: 'not-ready', readyAtMs: 0 })
        });
        await vi.advanceTimersByTimeAsync(200);

        expect(stated).toEqual(['retained']);
    });

    it('a copy under an attempt when its message is stated is not watched again when that attempt ends', async () => {
        const { deadlines, stated, diagnosed } = createDeadlines({ capacity: 4 });
        const held = toHeldSend('stated', Date.now() + 100, 0);
        const inFlight = toHeldSend('stated', Date.now() + 100, 1);
        deadlines.hold(held);
        deadlines.hold(inFlight);
        deadlines.startAttempt(inFlight.workKey);

        await vi.advanceTimersByTimeAsync(200);
        deadlines.recordSettlement(toExpiredFact('stated'));
        deadlines.settleAttempt(inFlight.workKey, inFlight, { status: 'not-ready', readyAtMs: 0 });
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

        deadlines.settleAttempt(retained.workKey, retained, {
            status: 'retained',
            settled: Promise.resolve({ status: 'not-ready', readyAtMs: 0 })
        });
        await vi.advanceTimersByTimeAsync(10);

        expect(logged).toEqual([['AL outbound held-send deadline watch failed', new Error('clock closed')]]);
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
