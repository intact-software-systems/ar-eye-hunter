import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessageHandlingPlan } from '@shared/al-contracts/al-policy.ts';
import { decodeALInboundWorkEntry } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import '../../../setup-browser-indexeddb.ts';
import type { InboundTestRuntime, InboundTestStorage } from '../inbound-runtime-test-fixture.ts';
import {
    createHeldTrackFixture,
    readGapRequestRanges,
    readGapRequests,
    readSkips,
    runSteps,
    session,
    withoutRepair,
    type HeldTrackFixtureInput,
    type Step
} from './held-track-steps.ts';

const START_MS = Date.UTC(2026, 11, 16, 12);
const STORAGES: readonly InboundTestStorage[] = ['memory', 'indexeddb'];
const LONG_TTL_MS = 900_000;

let fixtureCount = 0;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START_MS);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

type FixtureOptions = Pick<HeldTrackFixtureInput, 'canDispatchMessage' | 'plan' | 'stretchDraw'>;

function createFixture(storage: InboundTestStorage, options: FixtureOptions = {}): InboundTestRuntime {
    fixtureCount += 1;
    return createHeldTrackFixture({
        name: `session-gap-timers-${storage}-${fixtureCount}`,
        orderingObserver: 'addressed',
        storage,
        ...options,
        // The product's track lifetime from the last progress (al-runtime-stores.ts), which a waiting timer lives for.
        orderingTrackTtlMs: 3_600_000
    });
}

/** Each unfinished gap timer row: the attempts it has spent and the copy it names. */
async function readUnfinishedGapTimers(
    fixture: InboundTestRuntime
): Promise<readonly Readonly<{ attempts: number; msgId: string; }>[]> {
    const { workQueue, admissionStore } = fixture.stores;
    const timers: Readonly<{ attempts: number; msgId: string; }>[] = [];
    for (const key of await workQueue.getAllKeys()) {
        const entry = await workQueue.getItem(key);
        if (entry === undefined || entry === null || entry.status === EntityStatus.COMPLETED) {
            continue;
        }
        const { payload } = decodeALInboundWorkEntry(entry, admissionStore.namespace);
        if (payload.kind === 'renew-gap') {
            timers.push({ attempts: entry.dequeueAudit.attempts, msgId: payload.message.msgId });
        }
    }
    return timers;
}

function wait(ms: number, stepMs: number): readonly Step[] {
    return Array.from({ length: Math.ceil(ms / stepMs) }, () => ({ advanceMs: stepMs }));
}

// D1109: at a session each sequence held copies wait behind lies in the range of the one timer armed when it opened, so
// it is given up no earlier than 7 s after it opened at a stretch of 1, also when a gap below it filled first.
describe('a session with several gaps open', { timeout: 60_000 }, () => {
    it.each(STORAGES)('on %s, still delivers a 4 that arrives 6.5 s after its gap opened, once a late 2 filled the gap below', async (storage) => {
        const fixture = createFixture(storage);
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2 }),
            { advanceMs: 980 },
            session({ seq: 5, priorSeq: 4 }),
            session({ seq: 2, priorSeq: 1 }),
            { advanceMs: 5_500 },
            session({ seq: 4, priorSeq: 3 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 2, 3, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([]);
    });

    it('gives the 4 up 7 s after its gap opened, not when the timer of the filled gap below falls due', async () => {
        const fixture = createFixture('memory');
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2 }),
            { advanceMs: 980 },
            session({ seq: 5, priorSeq: 4 }),
            session({ seq: 2, priorSeq: 1 }),
            ...wait(5_750, 250)
        ]);
        // runSteps lets the lane run on for a second after its steps: 6.75 s after 4's gap opened.
        expect(readSkips(fixture)).toEqual([]);

        const outcome = await runSteps(fixture, wait(500, 250));

        expect(outcome).toEqual({ delivered: [1, 2, 3, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 4, throughSeq: 4, reason: 'gave-up' }]);
    });

    it('asks for each lost message once when every one arrives within a second, as the WS server and main do', async () => {
        const fixture = createFixture('memory');
        const lost = new Set([3, 4, 9, 15, 16, 17, 22, 30, 31, 38, 44, 45, 51, 57, 58]);
        const steps: Step[] = [];
        for (let seq = 1; seq <= 66; seq += 1) {
            if (seq <= 60 && !lost.has(seq)) {
                steps.push(session({ seq, priorSeq: seq - 1 }));
            }
            const late = seq - 6;
            if (lost.has(late)) {
                steps.push(session({ seq: late, priorSeq: late - 1 }));
            }
            steps.push({ advanceMs: 100 });
        }
        const outcome = await runSteps(fixture, [...steps, ...wait(12_000, 1_000)]);

        expect(outcome.delivered).toEqual(Array.from({ length: 60 }, (_, index) => index + 1));
        expect(readSkips(fixture)).toEqual([]);
        expect(readGapRequests(fixture).every((request) => request.endsWith('#1'))).toBe(true);
    });

    it('gives forty gaps opened together up within two seconds of their own last timers', async () => {
        const fixture = createFixture('memory');
        const copies = Array.from({ length: 40 }, (_, index) => 2 * index + 3);
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0, ttlMs: LONG_TTL_MS }),
            ...copies.map((seq) => session({ seq, priorSeq: seq - 1, ttlMs: LONG_TTL_MS })),
            ...wait(7_000, 250)
        ]);
        await runSteps(fixture, wait(1_000, 250));

        expect(fixture.deliveredMessages).toHaveLength(41);
        expect(readSkips(fixture)).toHaveLength(40);
    });
});

// Third review of #1185, finding 1: the gap below a held copy fills after that copy expired; the timer over the gap
// above still ends it, so the conversation goes on.
describe('a session whose held copy behind a gap expired before the gap below filled', { timeout: 60_000 }, () => {
    it.each(STORAGES)('on %s, still delivers 5, 6 and 7 after 4, whose record said 3 was for others, expired', async (storage) => {
        const fixture = createFixture(storage);
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 4, priorSeq: 2, ttlMs: 300 }),
            { advanceMs: 400 },
            session({ seq: 2, priorSeq: 1 }),
            ...wait(5_000, 1_000),
            session({ seq: 5, priorSeq: 4 }),
            session({ seq: 6, priorSeq: 5 }),
            ...wait(30_000, 1_000),
            session({ seq: 7, priorSeq: 6 }),
            ...wait(30_000, 1_000)
        ]);

        expect(outcome).toEqual({ delivered: [1, 2, 5, 6, 7], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 3, throughSeq: 3, reason: 'gave-up' },
            { fromSeq: 4, throughSeq: 4, reason: 'held-message-expired' }
        ]);
    });

    it('delivers 7 after two such gaps, the lower filled late', async () => {
        const fixture = createFixture('memory');
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2, ttlMs: 300 }),
            session({ seq: 6, priorSeq: 4, ttlMs: 300 }),
            { advanceMs: 1_000 },
            session({ seq: 2, priorSeq: 1 }),
            { advanceMs: 1_000 },
            session({ seq: 4, priorSeq: 3 }),
            ...wait(30_000, 1_000),
            session({ seq: 7, priorSeq: 6 }),
            ...wait(30_000, 1_000)
        ]);

        expect(outcome.delivered.at(-1)).toBe(7);
        expect(outcome.resynchronized).toEqual([]);
    });
});

// Third review of #1185, finding 2: a last timer ends every piece of its own range in one run, and spends no attempt
// for an end that committed, so a burst that breaks into many pieces neither stops the conversation nor lets copies
// that arrived in time expire.
describe('a session whose one gap breaks into many pieces', { timeout: 60_000 }, () => {
    it('gives up the 29 pieces of a 58-message gap in one run and goes on, every copy that arrived delivered', async () => {
        const fixture = createFixture('memory');
        const ttlMs = 30_000;
        const repaired = Array.from({ length: 29 }, (_, index) => 2 * index + 3);
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0, ttlMs }),
            session({ seq: 60, priorSeq: 59, ttlMs }),
            { advanceMs: 500 },
            ...repaired.map((seq) => session({ seq, priorSeq: seq - 1, ttlMs }))
        ]);
        // Built now, so each later copy lives long enough to arrive.
        const steps: Step[] = [];
        for (let seq = 61; seq <= 80; seq += 1) {
            steps.push({ advanceMs: 2_000 }, session({ seq, priorSeq: seq - 1, ttlMs: LONG_TTL_MS }));
        }
        const outcome = await runSteps(fixture, steps);

        expect(outcome.delivered).toEqual([1, ...repaired, ...Array.from({ length: 21 }, (_, index) => 60 + index)]);
        expect(readSkips(fixture).every((skip) => skip.reason === 'gave-up')).toBe(true);
        expect(readSkips(fixture)).toHaveLength(29);
    });

    it('spends no attempt when an end that committed must wait for the delivery at the position', async () => {
        let listening = false;
        const fixture = createFixture('memory', { canDispatchMessage: () => listening });
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 5, priorSeq: 4, ttlMs: 300 }),
            { advanceMs: 500 },
            session({ seq: 3, priorSeq: 2 }),
            ...wait(9_000, 250)
        ]);
        const attempts = (await readUnfinishedGapTimers(fixture)).map((timer) => timer.attempts);
        listening = true;
        const outcome = await runSteps(fixture, wait(2_000, 250));

        expect(attempts).toEqual([0]);
        expect(outcome).toEqual({ delivered: [1, 3], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 4, throughSeq: 4, reason: 'gave-up' },
            { fromSeq: 5, throughSeq: 5, reason: 'held-message-expired' }
        ]);
    });
});

// Third review of #1185, finding 3: a timer over the track's start asks, as on `main`, when no live copy is held at all,
// for what the arrival that armed it found missing; with a live copy held it asks only where one of them asks for repair
// (D1109).
describe('a session whose gap at the track\'s start has no live copy held', { timeout: 60_000 }, () => {
    it('asks again for a lost 1 after the short-lived 2 that revealed it expired, and delivers the repair', async () => {
        const fixture = createFixture('memory');
        await runSteps(fixture, [session({ seq: 2, priorSeq: 1, ttlMs: 800 }), ...wait(1_000, 1_000)]);
        const outcome = await runSteps(fixture, [session({ seq: 1, priorSeq: 0 })]);

        expect(readGapRequests(fixture)).toEqual(['nack 2 #1', 'repair 2 #1', 'nack 2 #2', 'repair 2 #2']);
        expect(outcome).toEqual({ delivered: [1], resynchronized: [] });
    });

    it('asks for the start a short-lived copy without repair or record revealed, once that copy expired', async () => {
        const fixture = createFixture('memory');
        const unrecorded = { ...session({ seq: 3, priorSeq: 2, ttlMs: 500 }), ordering: { orderingKey: 'chat', seq: 3 } };
        await runSteps(fixture, [withoutRepair(unrecorded), ...wait(8_000, 1_000)]);

        expect(readGapRequests(fixture)).toEqual(['nack 3 #2', 'repair 3 #2', 'nack 3 #3', 'repair 3 #3']);
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 1, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' }
        ]);
    });

    // Review of round F: a page names only what its own arrivals found missing, as on `main`, not a sequence the record
    // of the copy that revealed the gap said was for others.
    it('asks for the start only what the copy that revealed it found missing, also once that copy expired', async () => {
        const fixture = createFixture('memory');
        await runSteps(fixture, [session({ seq: 3, priorSeq: 1, ttlMs: 1_500 }), ...wait(8_000, 1_000)]);

        expect(readGapRequestRanges(fixture)).toEqual([1, 2, 3].flatMap((request) => [`nack #${request} 1-1`, `repair #${request} 1-1`]));
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 1, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' }
        ]);
    });

    it('asks nothing for the start while a live copy without repair is held', async () => {
        const fixture = createFixture('memory');
        await runSteps(fixture, [withoutRepair(session({ seq: 2, priorSeq: 1 })), ...wait(8_000, 1_000)]);

        expect(readGapRequests(fixture)).toEqual([]);
        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([2]);
    });
});

describe('a session whose application is away', { timeout: 60_000 }, () => {
    it.each(STORAGES)('on %s, still ends the hold and goes on once the application returns after seven minutes', async (storage) => {
        let listening = false;
        const fixture = createFixture(storage, { canDispatchMessage: () => listening });
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0, ttlMs: LONG_TTL_MS }),
            session({ seq: 3, priorSeq: 2, ttlMs: 2_000 }),
            ...wait(420_000, 30_000)
        ]);
        listening = true;
        const outcome = await runSteps(fixture, [
            ...wait(5_000, 1_000),
            session({ seq: 4, priorSeq: 3 }),
            session({ seq: 5, priorSeq: 4 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' }
        ]);
    });
});

// Fourth overview of #1185, the wrong wait: a session times every sequence between its top held copy and a new one from
// the start, also one a record says is for others, so the messages behind it wait for one timer, not two.
describe('a session whose held copy said a sequence was for others and then expired', { timeout: 60_000 }, () => {
    it.each(STORAGES.flatMap((storage) => [30_000, 12_000].map((ttlMs) => [storage, ttlMs] as const)))(
        'on %s, delivers a 5 that lives %i ms at the 7 s of the timer 4 armed, though 2 fills at 6.5 s',
        async (storage, ttlMs) => {
            const fixture = createFixture(storage);
            const outcome = await runSteps(fixture, [
                session({ seq: 1, priorSeq: 0 }),
                session({ seq: 4, priorSeq: 2, ttlMs: 2_000 }),
                { advanceMs: 500 },
                session({ seq: 5, priorSeq: 4, ttlMs }),
                ...wait(6_000, 250),
                session({ seq: 2, priorSeq: 1 }),
                ...wait(500, 250)
            ]);

            // runSteps lets the lane run on for a second after its steps: 8 s after 4 arrived.
            expect(outcome).toEqual({ delivered: [1, 2, 5], resynchronized: [] });
            expect(readSkips(fixture)).toEqual([
                { fromSeq: 3, throughSeq: 3, reason: 'gave-up' },
                { fromSeq: 4, throughSeq: 4, reason: 'held-message-expired' }
            ]);
        }
    );
});

/** The plan of a copy its session may not deliver at the moment: its sender is out of the room. */
function toFencedPlan(plan: ALMessageHandlingPlan): ALMessageHandlingPlan {
    return {
        ...plan,
        dropReason: 'membership-fenced: sender',
        dropReasonCode: 'membership-fenced',
        localDelivery: { enabled: false, persist: false, deferred: false }
    };
}

// Fourth review of #1185, finding 1: at a session, a last timer whose copy may not be delivered at that moment waits and
// runs again until that copy may be delivered or has expired; it never sends the WS server's last request instead.
describe('a session whose held copy may not be delivered when the last timer runs', { timeout: 60_000 }, () => {
    it.each(STORAGES)('on %s, goes on after the sender was out of the room for the moment the last timer ran', async (storage) => {
        let away = false;
        const fixture = createFixture(storage, { plan: (plan) => away ? toFencedPlan(plan) : plan });
        await runSteps(fixture, [session({ seq: 1, priorSeq: 0 }), session({ seq: 3, priorSeq: 2 }), ...wait(4_000, 1_000)]);
        away = true;
        await runSteps(fixture, wait(4_000, 1_000));
        away = false;
        const timers = (await readUnfinishedGapTimers(fixture)).length;
        for (const seq of [4, 5, 6]) {
            await runSteps(fixture, [session({ seq, priorSeq: seq - 1 }), ...wait(20_000, 1_000)]);
        }

        expect(timers).toBe(1);
        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1, 3, 4, 5, 6]);
        expect(readSkips(fixture)).toEqual([{ fromSeq: 2, throughSeq: 2, reason: 'gave-up' }]);
    });

    it('passes a copy it may never deliver once that copy expired, and goes on', async () => {
        let refusing = false;
        const fixture = createFixture('memory', {
            plan: (plan, msg) => refusing && msg.ordering?.seq === 3 ? { ...plan, dropReason: 'unauthorized' } : plan
        });
        await runSteps(fixture, [session({ seq: 1, priorSeq: 0 }), session({ seq: 3, priorSeq: 2, ttlMs: 20_000 })]);
        refusing = true;
        await runSteps(fixture, wait(19_000, 1_000));
        expect(readGapRequests(fixture).filter((request) => request.endsWith('#4'))).toEqual([]);
        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1]);

        const outcome = await runSteps(fixture, [...wait(2_000, 1_000), session({ seq: 4, priorSeq: 3 })]);

        expect(outcome.delivered).toEqual([1, 4]);
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' }
        ]);
    });

    // The timer lives the track's lifetime from the reveal; a copy that arrived later can outlive it while the sender
    // keeps the track alive.
    it('passes such a copy that outlives the timer over its gap once that copy expired, and goes on', async () => {
        let refusing = false;
        const fixture = createMinuteTrackFixture('memory', (seq) => refusing && seq === 3);
        await runSteps(fixture, [session({ seq: 1, priorSeq: 0 }), session({ seq: 5, priorSeq: 4, ttlMs: 2_000 }), { advanceMs: 1_000 }]);
        await runSteps(fixture, [session({ seq: 3, priorSeq: 2, ttlMs: 120_000 })]);
        refusing = true;
        const later = Array.from({ length: 20 }, (_, index) => index + 6);
        for (const seq of later) {
            await runSteps(fixture, [session({ seq, priorSeq: seq - 1, ttlMs: 600_000 }), ...wait(9_000, 1_000)]);
        }

        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1, ...later]);
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' },
            { fromSeq: 4, throughSeq: 4, reason: 'gave-up' },
            { fromSeq: 5, throughSeq: 5, reason: 'held-message-expired' }
        ]);
    });

    // Review of round F: the copy the end waits for can be the one that armed the timer, and a copy that outlives the
    // track's lifetime makes its timer hand the wait over.
    it.each(STORAGES.flatMap((storage) => [30_000, 59_000, 61_000, 120_000].map((ttlMs) => [storage, ttlMs] as const)))(
        'on %s, passes the copy that armed the timer, which it may never deliver, at a lifetime of %i ms, and goes on',
        async (storage, ttlMs) => {
            let refusing = false;
            const fixture = createMinuteTrackFixture(storage, (seq) => refusing && seq === 3);
            await runSteps(fixture, [session({ seq: 1, priorSeq: 0 }), session({ seq: 3, priorSeq: 2, ttlMs })]);
            refusing = true;
            const later = Array.from({ length: 20 }, (_, index) => index + 4);
            for (const seq of later) {
                await runSteps(fixture, [session({ seq, priorSeq: seq - 1, ttlMs: 600_000 }), ...wait(9_000, 1_000)]);
            }

            expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1, ...later]);
            expect(readSkips(fixture)).toEqual([
                { fromSeq: 2, throughSeq: 2, reason: 'gave-up' },
                { fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' }
            ]);
        }
    );

    // The wait outlives two timer rows, each handing it to the next; one timer, the one the copy 3 armed, stays over 2.
    it.each(STORAGES)('on %s, waits past two timer rows while the copies it would enter at may not be delivered, and goes on once one may', async (storage) => {
        const refused = new Set<number>();
        const fixture = createMinuteTrackFixture(storage, (seq) => refused.has(seq));
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2, ttlMs: 61_000 }),
            session({ seq: 4, priorSeq: 3, ttlMs: 600_000 })
        ]);
        refused.add(3).add(4);
        const later = Array.from({ length: 20 }, (_, index) => index + 5);
        let waitedFor: readonly string[] = [];
        for (const seq of later) {
            if (seq === 20) {
                waitedFor = (await readUnfinishedGapTimers(fixture)).map((timer) => timer.msgId);
                refused.delete(4);
            }
            await runSteps(fixture, [session({ seq, priorSeq: seq - 1, ttlMs: 600_000 }), ...wait(9_000, 1_000)]);
        }

        expect(waitedFor).toEqual(['3']);
        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1, 4, ...later]);
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' }
        ]);
    });
});

/** A session whose track lives a minute from its last progress, refusing each copy `refuses` names at the moment. */
function createMinuteTrackFixture(storage: InboundTestStorage, refuses: (seq: number) => boolean): InboundTestRuntime {
    fixtureCount += 1;
    return createHeldTrackFixture({
        name: `session-gap-timers-minute-${storage}-${fixtureCount}`,
        orderingObserver: 'addressed',
        storage,
        plan: (plan, msg) => refuses(msg.ordering?.seq ?? 0) ? { ...plan, dropReason: 'unauthorized' } : plan,
        orderingTrackTtlMs: 60_000
    });
}

// Fourth review of #1185, finding 2: after an end that committed, the next piece of the gap is due at once, so copies
// that arrived in time do not expire while the pieces end one interval apart.
describe('a session whose one gap breaks into pieces of long- and short-lived copies', { timeout: 120_000 }, () => {
    it.each([0, 0.999])('delivers every long-lived copy that arrived in time, at a stretch draw of %s', async (stretchDraw) => {
        const fixture = createFixture('memory', { stretchDraw });
        const ttlMs = 30_000;
        const long = Array.from({ length: 15 }, (_, index) => 4 * index + 3);
        const short = Array.from({ length: 14 }, (_, index) => 4 * index + 5);
        await runSteps(fixture, [session({ seq: 1, priorSeq: 0, ttlMs }), session({ seq: 62, priorSeq: 61, ttlMs }), { advanceMs: 500 }]);
        await runSteps(
            fixture,
            [...long, ...short].sort((a, b) => a - b).map((seq) => session({ seq, priorSeq: seq - 1, ttlMs: long.includes(seq) ? ttlMs : 300 }))
        );

        const outcome = await runSteps(fixture, wait(30_000, 250));

        expect(outcome.delivered).toEqual([1, ...long, 62]);
    });
});

/** How many times the lane ran a gap timer. */
function countTimerRuns(fixture: InboundTestRuntime): number {
    return fixture.diagnostics.filter((event) => event.kind === 'claim-settled' && event.payloadKind === 'renew-gap').length;
}

// An end that committed is due again at once; an end that committed nothing waits a first interval, so the lane never
// runs a timer in a loop.
describe('a session whose end cannot go on at once', { timeout: 60_000 }, () => {
    it('runs a timer about once a second while no one listens for the delivery at the position', async () => {
        let listening = false;
        const fixture = createFixture('memory', { canDispatchMessage: () => listening });
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 5, priorSeq: 4, ttlMs: 300 }),
            { advanceMs: 500 },
            session({ seq: 3, priorSeq: 2 }),
            ...wait(8_000, 250)
        ]);
        const before = countTimerRuns(fixture);
        await runSteps(fixture, wait(10_000, 250));
        listening = true;
        const outcome = await runSteps(fixture, wait(2_000, 250));

        expect(countTimerRuns(fixture) - before).toBeLessThanOrEqual(14);
        expect(outcome.delivered).toEqual([1, 3]);
    });

    it('backs off while every end\'s commit after the first is refused', async () => {
        const fixture = createFixture('memory');
        const held = Array.from({ length: 10 }, (_, index) => 2 * index + 3);
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0, ttlMs: LONG_TTL_MS }),
            session({ seq: 24, priorSeq: 23, ttlMs: LONG_TTL_MS }),
            ...held.map((seq) => session({ seq, priorSeq: seq - 1, ttlMs: LONG_TTL_MS })),
            ...wait(5_000, 1_000)
        ]);
        const store = fixture.stores.admissionStore;
        const commit = store.commitBundle.bind(store);
        let ends = 0;
        vi.spyOn(store, 'commitBundle').mockImplementation(async (bundle) => {
            const end = bundle.mutations.some((mutation) => mutation.kind === 'set-ordering');
            ends += end ? 1 : 0;
            return end && ends > 1 ? 'conflict' : await commit(bundle);
        });
        const before = countTimerRuns(fixture);
        await runSteps(fixture, wait(10_000, 250));

        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1, 3]);
        expect(countTimerRuns(fixture) - before).toBeLessThanOrEqual(14);
    });
});
