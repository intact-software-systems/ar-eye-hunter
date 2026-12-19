import { describe, expect, it, onTestFinished } from 'vitest';

import { AL_INBOUND_WORK_LEASE_MS } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { AL_INBOUND_WORK_PAGE_SIZE } from '@shared/alm/inbound/read-al-inbound-work-selection.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import '../../../../setup-browser-indexeddb.ts';
import { INBOUND_TEST_SOURCE, readInboundTestWorkRows, type InboundTestStorage } from '../../inbound-runtime-test-fixture.ts';
import { session } from '../session-copies.ts';
import {
    countClaimedDeliveries,
    createHold,
    createHoldingPage,
    readEndedForGood,
    readLeaseEndMs,
    runTabsUntil,
    type Hold
} from './holding-pages.ts';
import { admit, createNoticePage, runUntil, setPageTime, useNoticePageClock, type Heard, type NoticePage } from './notice-pages.ts';
import { STORAGES, T0 } from './session-look-pages.ts';

// The work loop renews a held claim at half the lease, as long as the store accepts: the store refuses a renewal whose
// lease end plus half a lease would reach the row's end (D1117, rulings 9 and 10). An ordered copy's rows end one lease
// past its lifetime, so a copy claimed at 0 with a lifetime L keeps its claim renewed while 5 s steps stay below L - 5 s.
useNoticePageClock();

interface HoldingSession {
    readonly hold: Hold;
    readonly holding: NoticePage;
}

/** A page that delivered 1 and handed 2, with the lifetime `ttlMs`, to a handler that holds it from 0; 3 waits. */
async function startHolding(name: string, storage: InboundTestStorage, ttlMs: number): Promise<HoldingSession> {
    const hold = createHold(2);
    const holding = createHoldingPage(`${name}-${storage}`, storage, hold);
    await admit(holding.page, { seq: 1, priorSeq: 0 });
    await runUntil(holding.page, 0);
    await admit(holding.page, { seq: 2, priorSeq: 1, ttlMs });
    await admit(holding.page, { seq: 3, priorSeq: 2 });
    await runUntil(holding.page, 0);
    expect(hold.claimedAtMs()).toBe(0);
    return { hold, holding };
}

describe('a session whose app holds a copy past its claim\'s first lease, the claim renewed', () => {
    // 2 has a 30 s lifetime: its rows end at 40 s, and its claim is renewed every 5 s up to 20 s. The handler returns at
    // 12 s, after the claim's first lease ended at 10 s.
    const ttlMs = 30_000;
    const returnsAtMs = 12_000;

    it.each(STORAGES)('on %s, with one tab, renews the lease past its first end and delivers the copy, then 3', async (storage) => {
        const { hold, holding } = await startHolding('renewed-one-tab', storage, ttlMs);
        const firstLeaseEndMs = await readLeaseEndMs(holding.page);
        await runUntil(holding.page, AL_INBOUND_WORK_LEASE_MS + 250);
        expect(await readLeaseEndMs(holding.page)).toBeGreaterThan(firstLeaseEndMs);
        await runUntil(holding.page, returnsAtMs);
        expect(holding.heard).toEqual([1, 2]);
        hold.end();
        await runUntil(holding.page, returnsAtMs + 1_000);

        expect(holding.heard).toEqual([1, 2, 'handled 2', 3]);
        expect(await readEndedForGood(holding.page)).toEqual([]);
        expect((await readInboundTestWorkRows(holding.page.stores)).map((row) => row.entry.status)).toEqual([
            EntityStatus.COMPLETED,
            EntityStatus.COMPLETED,
            EntityStatus.COMPLETED
        ]);
    });

    it.each(STORAGES)('on %s, with two tabs, the other tells nothing at the first lease end, and 3 follows the copy', async (storage) => {
        const { hold, holding } = await startHolding('renewed-two-tabs', storage, ttlMs);
        const other = createNoticePage(`renewed-two-tabs-other-${storage}`, storage, { tabOf: holding });
        await runTabsUntil([other.page, holding.page], returnsAtMs);
        expect(holding.heard).toEqual([1, 2]);
        hold.end();
        await runTabsUntil([other.page, holding.page], returnsAtMs + 1_000);

        expect(holding.heard).toEqual([1, 2, 'handled 2', 3]);
        expect(await readEndedForGood(holding.page)).toEqual([]);
    });
});

describe('a session whose app holds a copy claimed within one and a half leases of its rows\' end', () => {
    // 2 has a 5 s lifetime: its rows end at 15 s, so the store refuses the claim's first renewal, at 5 s, and the claim
    // keeps its first lease, to 10 s.
    const ttlMs = 5_000;

    it.each(STORAGES)('on %s, with one tab, keeps the first lease and delivers the copy the handler returns inside it', async (storage) => {
        const { hold, holding } = await startHolding('first-lease-kept', storage, ttlMs);
        const firstLeaseEndMs = await readLeaseEndMs(holding.page);
        await runUntil(holding.page, firstLeaseEndMs - 500);
        expect(await readLeaseEndMs(holding.page)).toBe(firstLeaseEndMs);
        hold.end();
        await runUntil(holding.page, firstLeaseEndMs);

        expect(holding.heard).toEqual([1, 2, 'handled 2', 3]);
        expect(await readEndedForGood(holding.page)).toEqual([]);
    });

    it.each(STORAGES)('on %s, with two tabs, the other tells it unfinished at the first lease end and delivers 3', async (storage) => {
        const { hold, holding } = await startHolding('first-lease-two-tabs', storage, ttlMs);
        const other = createNoticePage(`first-lease-two-tabs-other-${storage}`, storage, { tabOf: holding });
        const firstLeaseEndMs = await readLeaseEndMs(holding.page);
        await runTabsUntil([other.page, holding.page], firstLeaseEndMs - 1);
        expect(holding.heard).toEqual([1, 2]);
        await runTabsUntil([other.page, holding.page], firstLeaseEndMs + 250);
        expect(holding.heard).toEqual([1, 2, 'delivery-unfinished 2-2', 3]);
        hold.end();
        await runTabsUntil([other.page, holding.page], firstLeaseEndMs + 1_000);

        expect(holding.heard).toEqual([1, 2, 'delivery-unfinished 2-2', 3, 'handled 2']);
        expect(await readEndedForGood(holding.page)).toEqual([]);
    });
});

/** When the other tab told the held copy, and when the holding claim's last lease ended, after `T0`. */
interface PastRowsTelling {
    readonly heard: readonly Heard[];
    readonly firstLeaseEndMs: number;
    readonly lastLeaseEndMs: number;
    readonly toldAtMs: number;
}

/** Holds 2 from 0 with two tabs until the other tells it, or its rows end; the handler returns after them. */
async function runPastRows(ttlMs: number, storage: InboundTestStorage): Promise<PastRowsTelling> {
    const rowsEndMs = ttlMs + AL_INBOUND_WORK_LEASE_MS;
    const { hold, holding } = await startHolding(`past-rows-${ttlMs}`, storage, ttlMs);
    const other = createNoticePage(`past-rows-${ttlMs}-other-${storage}`, storage, { tabOf: holding });
    const firstLeaseEndMs = await readLeaseEndMs(holding.page);
    // No claim's last lease ends before its first lease or its lifetime does: the tabs run a second apart until then,
    // a quarter second apart while the other may tell, and a second apart again once it has.
    const tellsFromMs = Math.max(ttlMs, firstLeaseEndMs) - 1_000;
    await runTabsUntil([other.page, holding.page], tellsFromMs, 1_000);
    let lastLeaseEndMs = await readLeaseEndMs(holding.page);
    for (let atMs = tellsFromMs + 250; holding.heard.length === 2 && atMs < rowsEndMs; atMs += 250) {
        await runTabsUntil([other.page, holding.page], atMs);
        if (holding.heard.length === 2) {
            lastLeaseEndMs = await readLeaseEndMs(holding.page);
        }
    }
    const toldAtMs = Date.now() - T0;
    hold.end();
    await runTabsUntil([other.page, holding.page], rowsEndMs + 1_000, 1_000);
    expect(await readEndedForGood(holding.page)).toEqual([]);
    return { heard: holding.heard, firstLeaseEndMs, lastLeaseEndMs, toldAtMs };
}

describe('a session whose app holds a copy past its rows\' end, with two tabs', () => {
    // The claim lapses at the renewal the store refuses, and the other tab tells the copy unfinished once the claim's
    // last lease ends, before its rows end; the handler's return after them is heard last. The store refuses the
    // renewal at 5 s for a lifetime up to 10 s, so the lifetimes are two the claim is never renewed in, the two on each
    // side of that bound, and two renewed for longer.
    const lifetimesMs = [2_500, 5_000, 10_000, 10_250, 15_000, 20_000];
    const toCases = (ttlsMs: readonly number[]) => STORAGES.flatMap((storage) => ttlsMs.map((ttlMs) => [ttlMs, storage] as const));

    it.each(toCases(lifetimesMs.filter((ttlMs) => ttlMs > AL_INBOUND_WORK_LEASE_MS / 2)))(
        'with a %i ms lifetime on %s, renewed, the other tells it unfinished more than half a lease before the rows end',
        async (ttlMs, storage) => {
            const telling = await runPastRows(ttlMs, storage);

            expect(telling.heard).toEqual([1, 2, 'delivery-unfinished 2-2', 3, 'handled 2']);
            expect(telling.toldAtMs).toBeGreaterThanOrEqual(telling.lastLeaseEndMs);
            expect(telling.toldAtMs).toBeLessThanOrEqual(telling.lastLeaseEndMs + 250);
            expect(ttlMs + AL_INBOUND_WORK_LEASE_MS - telling.lastLeaseEndMs).toBeGreaterThan(AL_INBOUND_WORK_LEASE_MS / 2);
        }
    );

    it.each(toCases(lifetimesMs.filter((ttlMs) => ttlMs <= AL_INBOUND_WORK_LEASE_MS / 2)))(
        'with a %i ms lifetime on %s, never renewed, the other tells it unfinished at the first lease end',
        async (ttlMs, storage) => {
            const telling = await runPastRows(ttlMs, storage);

            expect(telling.heard).toEqual([1, 2, 'delivery-unfinished 2-2', 3, 'handled 2']);
            expect(telling.lastLeaseEndMs).toBe(telling.firstLeaseEndMs);
            expect(telling.toldAtMs).toBeGreaterThanOrEqual(telling.firstLeaseEndMs);
            expect(telling.toldAtMs).toBeLessThanOrEqual(telling.firstLeaseEndMs + 250);
        }
    );
});

describe('a session whose app holds a copy past its rows\' end, with one tab', () => {
    it.each(STORAGES)('on %s, with one tab, tells the copy the handler returns after its rows\' end unfinished, then delivers 3', async (storage) => {
        const ttlMs = 5_000;
        const { hold, holding } = await startHolding('past-rows-one-tab', storage, ttlMs);
        await runUntil(holding.page, ttlMs + AL_INBOUND_WORK_LEASE_MS + 3_000);
        hold.end();
        await runUntil(holding.page, ttlMs + AL_INBOUND_WORK_LEASE_MS + 8_000);

        expect(holding.heard).toEqual([1, 2, 'handled 2', 'delivery-unfinished 2-2', 3]);
        expect(await readEndedForGood(holding.page)).toEqual([]);
    });
});

describe('a session whose lapsed claim waits behind a page of renewed claims', () => {
    // Reserved rows are read by their reservation start (D1110), which a renewal moves: two tabs whose apps hold every
    // copy they are handed keep more claims than one page of work renewed, and the one copy whose rows end 15 s after
    // its claim is refused its renewal and lapses at its first lease end. That copy is admitted last and its key sorts
    // last, so only its reservation start, the oldest once the others are renewed, puts it in a third tab's first page:
    // the third tab tells it then.
    const keys = Array.from({ length: AL_INBOUND_WORK_PAGE_SIZE }, (_, index) => `held-${index}`);

    it.each(STORAGES)('on %s, the third tab tells the lapsed copy at its lease end, before its rows end', async (storage) => {
        const holding = createNoticePage(`lapsed-behind-page-${storage}`, storage, { receive: holdUntilCaseEnds });
        const second = createNoticePage(`lapsed-behind-page-second-${storage}`, storage, {
            tabOf: holding,
            receive: holdUntilCaseEnds
        });
        for (const orderingKey of keys) {
            await holding.page.runtime.admitIncomingMessage(session({ orderingKey, seq: 1, priorSeq: 0 }), INBOUND_TEST_SOURCE);
        }
        setPageTime(holding.page, 1);
        await holding.page.runtime.admitIncomingMessage(
            session({ orderingKey: 'lapsing', seq: 1, priorSeq: 0, ttlMs: 5_000 }),
            INBOUND_TEST_SOURCE
        );
        await runTabsUntil([holding.page, second.page], 1);
        expect(await countClaimedDeliveries(holding.page)).toBe(keys.length + 1);
        const third = createNoticePage(`lapsed-behind-page-third-${storage}`, storage, { tabOf: holding });
        await runTabsUntil([holding.page, second.page, third.page], AL_INBOUND_WORK_LEASE_MS - 1_000, 1_000);
        await runTabsUntil([holding.page, second.page, third.page], AL_INBOUND_WORK_LEASE_MS - 250);
        expect(holding.heard).not.toContain('delivery-unfinished 1-1');
        await runTabsUntil([holding.page, second.page, third.page], AL_INBOUND_WORK_LEASE_MS + 250);

        expect(holding.heard.filter((heard) => heard === 'delivery-unfinished 1-1')).toHaveLength(1);
        expect(await countClaimedDeliveries(holding.page)).toBe(keys.length);
    });
});

/** An app handler that holds every copy it is handed until the case ends. */
async function holdUntilCaseEnds(): Promise<void> {
    await new Promise<void>((_, reject) => {
        onTestFinished(() => reject(new Error('The case ended')));
    });
}
