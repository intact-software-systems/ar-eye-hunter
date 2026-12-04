import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import {
    ALOutboundHeldSendDeadlines,
    type ALOutboundHeldSend
} from '@shared/alm/outbound/lane/al-outbound-held-send-deadlines.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

function toHeldSend(msgId: string, deadlineAtMs: number): ALOutboundHeldSend {
    return {
        workKey: `work-${msgId}`,
        msgId,
        traceId: `trace-${msgId}`,
        corrId: `corr-${msgId}`,
        effectKind: 'send-prepared',
        deadlineAtMs
    };
}

/** Deadlines whose statements are collected by message id. */
function createDeadlines(capacity: number, ended: ReadonlySet<string> = new Set()) {
    const stated: string[] = [];
    const deadlines = new ALOutboundHeldSendDeadlines({
        timers: createDefaultTimers(),
        capacity,
        isEnded: (msgId) => ended.has(msgId),
        stateExpiry: (heldSend) => stated.push(heldSend.msgId)
    });
    return { deadlines, stated };
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
    vi.useRealTimers();
});

describe('the held-send deadlines', () => {
    it('a hold past the bound is not stated and an earlier hold still is', async () => {
        const { deadlines, stated } = createDeadlines(1);

        expect(deadlines.hold(toHeldSend('first', Date.now() + 100))).toBe('held');
        expect(deadlines.hold(toHeldSend('past-the-bound', Date.now() + 50))).toBe('full');
        await vi.advanceTimersByTimeAsync(200);

        expect(stated).toEqual(['first']);
    });

    it('states each held send once at its own deadline, earliest first', async () => {
        const { deadlines, stated } = createDeadlines(4);
        deadlines.hold(toHeldSend('late', Date.now() + 200));
        deadlines.hold(toHeldSend('early', Date.now() + 100));

        await vi.advanceTimersByTimeAsync(99);
        expect(stated).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
        expect(stated).toEqual(['early']);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(stated).toEqual(['early', 'late']);
    });

    it('a released hold and a hold of a message the page ended state nothing', async () => {
        const { deadlines, stated } = createDeadlines(4, new Set(['ended']));
        deadlines.hold(toHeldSend('released', Date.now() + 100));
        deadlines.hold(toHeldSend('ended', Date.now() + 100));

        deadlines.release('work-released');
        await vi.advanceTimersByTimeAsync(200);

        expect(stated).toEqual([]);
    });

    it('a hold of the same work replaces the earlier deadline', async () => {
        const { deadlines, stated } = createDeadlines(4);
        deadlines.hold(toHeldSend('again', Date.now() + 100));
        deadlines.hold(toHeldSend('again', Date.now() + 300));

        await vi.advanceTimersByTimeAsync(200);
        expect(stated).toEqual([]);
        await vi.advanceTimersByTimeAsync(100);
        expect(stated).toEqual(['again']);
    });

    it('a disposed watch states nothing and holds nothing more', async () => {
        const { deadlines, stated } = createDeadlines(4);
        deadlines.hold(toHeldSend('before', Date.now() + 100));

        deadlines.dispose();

        expect(deadlines.hold(toHeldSend('after', Date.now() + 100))).toBe('disposed');
        await vi.advanceTimersByTimeAsync(200);
        expect(stated).toEqual([]);
    });
});
