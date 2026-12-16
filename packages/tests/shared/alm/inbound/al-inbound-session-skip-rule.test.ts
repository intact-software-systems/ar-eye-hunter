import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALPeerControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALOrderingObserver } from '@shared/alm/inbound/admission/resolve-al-ordering-observer-role.ts';

import '../../../setup-browser-indexeddb.ts';
import { INBOUND_TEST_SOURCE, type InboundTestRuntime, type InboundTestStorage } from '../inbound-runtime-test-fixture.ts';
import {
    createHeldTrackFixture,
    readSkips,
    RENEWAL_SCHEDULE,
    runSteps,
    session,
    wsLeg,
    type Step
} from './held-track-steps.ts';

const START_MS = Date.UTC(2026, 11, 12, 12);
const SHORT_TTL_MS = 2_000;
const STORAGES: readonly InboundTestStorage[] = ['memory', 'indexeddb'];

let fixtureCount = 0;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START_MS);
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

// D1109's rule at a session: an ordered conversation never stops for good because of sequences that were lost, expired,
// replaced or omitted; each sequence it moves past undelivered is stated once, with its true reason, except one its
// sender stated was not for this page; a gap's own last timer, never another's, gives it up.
describe('a session whose give-up meets held copies that expired', { timeout: 30_000 }, () => {
    it.each(STORAGES)('on %s, goes on past 2 and 4 lost and 6 expired while held between 5 and 7', async (storage) => {
        const fixture = createFixture('addressed', storage);
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2 }),
            session({ seq: 5, priorSeq: 4 }),
            session({ seq: 6, priorSeq: 5, ttlMs: SHORT_TTL_MS }),
            session({ seq: 7, priorSeq: 6 }),
            ...seconds(30),
            session({ seq: 8, priorSeq: 7 }),
            ...seconds(15)
        ]);

        expect(outcome).toEqual({ delivered: [1, 3, 5, 7, 8], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 4, throughSeq: 4, reason: 'gave-up' },
            { fromSeq: 6, throughSeq: 6, reason: 'held-message-expired' }
        ]);
    });

    it('goes on when 2 is lost and the held 4, which names 2, expires: 3 and 5 were for others', async () => {
        const fixture = createFixture('addressed', 'memory');
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 4, priorSeq: 2, ttlMs: SHORT_TTL_MS }),
            session({ seq: 6, priorSeq: 4 }),
            ...seconds(30),
            session({ seq: 7, priorSeq: 6 }),
            ...seconds(15)
        ]);

        expect(outcome).toEqual({ delivered: [1, 6, 7], resynchronized: [] });
        // A limit of D1109: 4's record that 3 was not for this session expired with 4, so 3 is stated given up.
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 2, throughSeq: 3, reason: 'gave-up' },
            { fromSeq: 4, throughSeq: 4, reason: 'held-message-expired' }
        ]);
    });

    it('goes on when a late 2 fills the gap below a held 4 that expired with its record that 3 was for others', async () => {
        const fixture = createFixture('addressed', 'memory');
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 4, priorSeq: 2, ttlMs: SHORT_TTL_MS }),
            session({ seq: 6, priorSeq: 4 }),
            ...seconds(3),
            session({ seq: 2, priorSeq: 1 }),
            ...seconds(15),
            session({ seq: 7, priorSeq: 6 }),
            ...seconds(15)
        ]);

        expect(outcome).toEqual({ delivered: [1, 2, 6, 7], resynchronized: [] });
        // A limit of D1109: 4's record that 3 was not for this session expired with 4, so 3 is stated given up.
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 3, throughSeq: 3, reason: 'gave-up' },
            { fromSeq: 4, throughSeq: 4, reason: 'held-message-expired' }
        ]);
    });

    it('states 4 given up between two copies that expired at the start', async () => {
        const fixture = createFixture('addressed', 'memory');
        await runSteps(fixture, [
            session({ seq: 3, priorSeq: 2, ttlMs: SHORT_TTL_MS }),
            session({ seq: 5, priorSeq: 4 }),
            ...seconds(12)
        ]);

        expect(readSkips(fixture)).toEqual([
            { fromSeq: 1, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' },
            { fromSeq: 4, throughSeq: 4, reason: 'gave-up' }
        ]);
    });

    it('states 6 expired when it arrived live and expired while 4 and 5 were missing', async () => {
        const fixture = createFixture('addressed', 'memory');
        await runSteps(fixture, [session({ seq: 1, priorSeq: 0 }), session({ seq: 3, priorSeq: 2 }), ...seconds(3)]);
        const outcome = await runSteps(fixture, [
            session({ seq: 6, priorSeq: 5, ttlMs: SHORT_TTL_MS }),
            session({ seq: 8, priorSeq: 7 }),
            ...seconds(20)
        ]);

        expect(outcome).toEqual({ delivered: [1, 3, 8], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 4, throughSeq: 5, reason: 'gave-up' },
            { fromSeq: 6, throughSeq: 6, reason: 'held-message-expired' },
            { fromSeq: 7, throughSeq: 7, reason: 'gave-up' }
        ]);
    });
});

// A rule that kept a gap open while no live copy is held behind it would stop this stream for good: each copy expires
// before the gap's last timer, so no timer ever finds one live. Measured with that rule: nothing delivered, no skip told.
describe('a session whose copies live shorter than the give-up', { timeout: 30_000 }, () => {
    it('gives up the lost 1 with no live copy held, and delivers 3 to 8 as each arrives', async () => {
        const fixture = createFixture('addressed', 'memory');
        for (let seq = 2; seq <= 8; seq += 1) {
            await runSteps(fixture, [session({ seq, priorSeq: seq - 1, ttlMs: 5_000 }), ...seconds(8)]);
        }
        const outcome = await runSteps(fixture, seconds(15));

        expect(outcome).toEqual({ delivered: [3, 4, 5, 6, 7, 8], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 1, throughSeq: 1, reason: 'gave-up' },
            { fromSeq: 2, throughSeq: 2, reason: 'held-message-expired' }
        ]);
    });
});

describe('a session with a gap whose last timer meets a late arrival', { timeout: 30_000 }, () => {
    it('delivers the 2 that arrives during the last timer of 2 and 4, and gives up only 4', async () => {
        const fixture = createFixture('addressed', 'memory');
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2 }),
            session({ seq: 5, priorSeq: 4 }),
            ...seconds(3)
        ]);
        admitDuringNextTrackRead(fixture, session({ seq: 2, priorSeq: 1 }));
        const outcome = await runSteps(fixture, seconds(8));

        expect(outcome).toEqual({ delivered: [1, 2, 3, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 4, throughSeq: 4, reason: 'gave-up' }]);
    });

    it.each(STORAGES)('on %s, keeps a second gap open for its own timers when the first one\'s copy arrives late', async (storage) => {
        const fixture = createFixture('addressed', storage);
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2 }),
            ...seconds(5),
            session({ seq: 5, priorSeq: 4 })
        ]);
        admitDuringNextTrackRead(fixture, session({ seq: 2, priorSeq: 1 }));
        const outcome = await runSteps(fixture, [...seconds(2), session({ seq: 4, priorSeq: 3 }), ...seconds(10)]);

        expect(outcome).toEqual({ delivered: [1, 2, 3, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([]);
    });
});

// Ruled 2026-12-16 (expired first): a page skips a message that arrived in order but expired before it was handed over,
// tells the app through the same listener, and delivers the rest in order.
describe('a session whose application does not take a message in time', { timeout: 30_000 }, () => {
    it.each(STORAGES)('on %s, states 2 expired when the handler refused it until it expired', async (storage) => {
        let refusing = true;
        const fixture = createFixture('addressed', storage, (msg) => !refusing || msg.ordering?.seq !== 2);
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 2, priorSeq: 1, ttlMs: SHORT_TTL_MS }),
            { advanceMs: 3_000 }
        ]);
        refusing = false;
        const outcome = await runSteps(fixture, [
            session({ seq: 3, priorSeq: 2 }),
            session({ seq: 4, priorSeq: 3 }),
            ...RENEWAL_SCHEDULE,
            { advanceMs: 20_000 },
            session({ seq: 5, priorSeq: 4 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 3, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 2, throughSeq: 2, reason: 'held-message-expired' }]);
    });

    it('states 2 expired when 3 is held behind it already', async () => {
        const fixture = createFixture('addressed', 'memory', (msg) => msg.ordering?.seq !== 2);
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 2, priorSeq: 1, ttlMs: SHORT_TTL_MS }),
            session({ seq: 3, priorSeq: 2 }),
            { advanceMs: 3_000 },
            ...RENEWAL_SCHEDULE,
            session({ seq: 4, priorSeq: 3 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 3, 4], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 2, throughSeq: 2, reason: 'held-message-expired' }]);
    });

    it('states 1 and 2 expired when the app listens only after they expired', async () => {
        let listening = false;
        const fixture = createFixture('addressed', 'memory', () => listening);
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0, ttlMs: SHORT_TTL_MS }),
            session({ seq: 2, priorSeq: 1, ttlMs: SHORT_TTL_MS }),
            { advanceMs: 5_000 }
        ]);
        listening = true;
        const outcome = await runSteps(fixture, [
            session({ seq: 3, priorSeq: 2 }),
            ...RENEWAL_SCHEDULE,
            session({ seq: 4, priorSeq: 3 }),
            { advanceMs: 20_000 },
            session({ seq: 5, priorSeq: 4 })
        ]);

        expect(outcome).toEqual({ delivered: [3, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 1, throughSeq: 2, reason: 'held-message-expired' }]);
    });

    it('states 2 expired on a page that opens after the page that held it closed', async () => {
        const name = 'session-skip-rule-reload';
        const before = createHeldTrackFixture({
            name,
            orderingObserver: 'addressed',
            storage: 'indexeddb',
            canDispatchMessage: (msg) => msg.ordering?.seq === 1
        });
        await runSteps(before, [session({ seq: 1, priorSeq: 0 }), session({ seq: 2, priorSeq: 1, ttlMs: SHORT_TTL_MS })]);
        await before.runtime.dispose();
        vi.setSystemTime(Date.now() + 30_000);
        const after = createHeldTrackFixture({ name, orderingObserver: 'addressed', storage: 'indexeddb' });
        const outcome = await runSteps(after, [
            session({ seq: 3, priorSeq: 2 }),
            ...RENEWAL_SCHEDULE,
            session({ seq: 4, priorSeq: 3 })
        ]);

        expect(outcome).toEqual({ delivered: [3, 4], resynchronized: [] });
        expect(readSkips(after)).toEqual([{ fromSeq: 2, throughSeq: 2, reason: 'held-message-expired' }]);
    });

    it('gives up a later gap at its own last timer when the hold of the start ends past an expired copy', async () => {
        const fixture = createFixture('addressed', 'memory');
        const atStartEnd = await runSteps(fixture, [
            session({ seq: 2, priorSeq: 1, ttlMs: SHORT_TTL_MS }),
            ...seconds(4),
            session({ seq: 4, priorSeq: 3 }),
            ...seconds(4)
        ]);

        expect(atStartEnd).toEqual({ delivered: [], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 1, throughSeq: 1, reason: 'gave-up' },
            { fromSeq: 2, throughSeq: 2, reason: 'held-message-expired' }
        ]);

        const outcome = await runSteps(fixture, seconds(5));

        expect(outcome).toEqual({ delivered: [4], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 1, throughSeq: 1, reason: 'gave-up' },
            { fromSeq: 2, throughSeq: 2, reason: 'held-message-expired' },
            { fromSeq: 3, throughSeq: 3, reason: 'gave-up' }
        ]);
    });

    it('goes on when 2 expired untaken and the gaps on both sides of the expired 4 are given up', async () => {
        let listening = false;
        const fixture = createFixture('addressed', 'memory', () => listening);
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 2, priorSeq: 1, ttlMs: 1_000 }),
            session({ seq: 4, priorSeq: 3, ttlMs: SHORT_TTL_MS }),
            session({ seq: 6, priorSeq: 5 })
        ]);
        listening = true;
        const outcome = await runSteps(fixture, seconds(25));

        expect(outcome).toEqual({ delivered: [1, 6], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 3, throughSeq: 3, reason: 'gave-up' },
            { fromSeq: 2, throughSeq: 2, reason: 'held-message-expired' },
            { fromSeq: 4, throughSeq: 4, reason: 'held-message-expired' },
            { fromSeq: 5, throughSeq: 5, reason: 'gave-up' }
        ]);
    });

    it('states 2 replaced when a newer message of its key arrived while the app was not listening', async () => {
        let listening = false;
        const fixture = createFixture('addressed', 'memory', () => listening);
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 2, priorSeq: 1, supersedenceKey: 'feed' }),
            session({ seq: 3, priorSeq: 2 }),
            session({ seq: 4, priorSeq: 3, supersedenceKey: 'feed' })
        ]);
        listening = true;
        const outcome = await runSteps(fixture, seconds(3));

        expect(outcome).toEqual({ delivered: [1, 3, 4], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 2, throughSeq: 2, reason: 'held-message-replaced' }]);
    });
});

describe('a session whose sender states sequences that are not for it', { timeout: 30_000 }, () => {
    it('states nothing for 3, which 4 names as not for it, and gives up only the lost 2', async () => {
        const fixture = createFixture('addressed', 'memory');
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 4, priorSeq: 2 }),
            ...RENEWAL_SCHEDULE,
            session({ seq: 5, priorSeq: 4 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 2, throughSeq: 2, reason: 'gave-up' }]);
    });

    it('states nothing for 2, which 3 names as not for it, with no gap to give up', async () => {
        const fixture = createFixture('addressed', 'memory');
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 1 }),
            session({ seq: 4, priorSeq: 3 }),
            ...RENEWAL_SCHEDULE
        ]);

        expect(outcome).toEqual({ delivered: [1, 3, 4], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([]);
    });
});

// The limits the rule leaves, as the limits page states them: each pins today's outcome, not the wanted one.
describe('a session at the stated limits of its skip rule', { timeout: 30_000 }, () => {
    it('stops at a jump past the 256 window and refuses each later copy', async () => {
        const fixture = createFixture('addressed', 'memory');
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 300, priorSeq: 299 }),
            ...RENEWAL_SCHEDULE,
            session({ seq: 301, priorSeq: 300 }),
            { advanceMs: 20_000 },
            session({ seq: 302, priorSeq: 301 })
        ]);

        expect(outcome).toEqual({ delivered: [1], resynchronized: [300, 301, 302] });
        expect(readSkips(fixture)).toEqual([]);
    });

    it('holds behind a gap it may not repair, and states nothing', async () => {
        const fixture = createFixture('addressed', 'memory');
        const outcome = await runSteps(fixture, [
            withoutRepair(session({ seq: 1, priorSeq: 0 })),
            withoutRepair(session({ seq: 3, priorSeq: 2 })),
            ...RENEWAL_SCHEDULE,
            { advanceMs: 20_000 },
            withoutRepair(session({ seq: 4, priorSeq: 3 }))
        ]);

        expect(outcome).toEqual({ delivered: [1], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([]);
    });

    it('states 3 again as expired when 4, which replaced it, expired before the give-up of 2', async () => {
        const fixture = createFixture('addressed', 'memory');
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2, supersedenceKey: 'feed' }),
            session({ seq: 4, priorSeq: 3, supersedenceKey: 'feed', ttlMs: SHORT_TTL_MS }),
            session({ seq: 5, priorSeq: 4 }),
            ...seconds(12)
        ]);

        expect(readSkips(fixture)).toEqual([
            { fromSeq: 3, throughSeq: 3, reason: 'held-message-replaced' },
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 3, throughSeq: 4, reason: 'held-message-expired' }
        ]);
    });
});

// The WS server keeps #1176's behaviour (D1106): its last timer of a gap above a position asks again and ends nothing.
describe('the WS server, for a gap above its position', () => {
    it('asks for 4 at each of its three timers and ends nothing', async () => {
        const fixture = createFixture('every-track', 'memory');
        await runSteps(fixture, [wsLeg({ seq: 5, priorSeq: 4 }), wsLeg({ seq: 3, priorSeq: 2 }), ...seconds(15)]);

        expect(readGapRequestNumbers(fixture)).toEqual([1, 1, 2, 3]);
    });
});

function createFixture(
    orderingObserver: ALOrderingObserver,
    storage: InboundTestStorage,
    canDispatchMessage?: (msg: ALMessage) => boolean
): InboundTestRuntime {
    fixtureCount += 1;
    return createHeldTrackFixture({ name: `session-skip-rule-${fixtureCount}`, orderingObserver, storage, canDispatchMessage });
}

function seconds(count: number): readonly Step[] {
    return Array.from({ length: count }, () => ({ advanceMs: 1_000 }));
}

/** Admits `late` inside the next read of its track, so the copy lands between a timer's read and its commit. */
function admitDuringNextTrackRead(fixture: InboundTestRuntime, late: ALMessage): void {
    const { admissionStore } = fixture.stores;
    const readOrderingTrack = admissionStore.readOrderingTrack.bind(admissionStore);
    let admitted = false;
    vi.spyOn(admissionStore, 'readOrderingTrack').mockImplementation(async (input) => {
        if (!admitted) {
            admitted = true;
            await fixture.runtime.admitIncomingMessage(late, INBOUND_TEST_SOURCE);
        }
        return await readOrderingTrack(input);
    });
}

/** The number of each gap NACK this runtime sent, in send order. */
function readGapRequestNumbers(fixture: InboundTestRuntime): readonly (number | undefined)[] {
    return fixture.controlSends.flat().flatMap((msg) => {
        const control = decodeALPeerControlMessage(msg).right;
        return control?.type === 'nack' && control.payload.reason === 'gap' ? [control.payload.gapRequestNumber] : [];
    });
}

function withoutRepair(msg: ALMessage): ALMessage {
    return { ...msg, qos: { ...msg.qos, repair: { algo: 'none' } } } as ALMessage;
}
