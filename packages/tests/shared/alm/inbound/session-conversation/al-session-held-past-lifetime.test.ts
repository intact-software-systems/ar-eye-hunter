import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_INBOUND_WORK_LEASE_MS } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { AL_SESSION_DELIVERY_LEASE_MARGIN_MS } from '@shared/alm/inbound/session-conversation/start-al-session-delivery-lease.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import '../../../../setup-browser-indexeddb.ts';
import {
    readInboundTestWorkRows,
    runInboundWorkDueNow,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../../inbound-runtime-test-fixture.ts';
import {
    admit,
    createNoticePage,
    runUntil,
    setPageTime,
    useNoticePageClock,
    type Heard,
    type NoticePage,
    type NoticePageInput
} from './notice-pages.ts';
import { STORAGES, T0 } from './session-look-pages.ts';

useNoticePageClock();

/** An app handler that holds the copy at `seq` until the case ends it, then notes that it returned. */
interface Hold {
    readonly receive: (msg: ALMessage, heard: Heard[]) => Promise<void>;
    /** When the page handed the held copy to the handler, after `T0`. */
    readonly claimedAtMs: () => number;
    /** Returns from the handler; with an error, the handler throws it, as a tab that is gone. */
    readonly end: (error?: Error) => void;
}

function createHold(seq: number): Hold {
    const state: { claimedAtMs: number | undefined; end: (error?: Error) => void; } = {
        claimedAtMs: undefined,
        end: () => undefined
    };
    return {
        receive: async (msg, heard) => {
            if (msg.ordering?.seq !== seq) {
                return;
            }
            state.claimedAtMs = Date.now() - T0;
            await new Promise<void>((resolve, reject) => {
                state.end = (error) => error === undefined ? resolve() : reject(error);
            });
            heard.push(`handled ${seq}`);
        },
        claimedAtMs: () => {
            if (state.claimedAtMs === undefined) {
                throw new Error(`The page has not handed ${seq} to the handler`);
            }
            return state.claimedAtMs;
        },
        end: (error) => state.end(error)
    };
}

/** A page whose app holds the copy at `seq`; the handler is ended when the case ends, so the page can be disposed. */
function createHoldingPage(name: string, storage: InboundTestStorage, hold: Hold, input: NoticePageInput = {}): NoticePage {
    const notices = createNoticePage(name, storage, { ...input, receive: hold.receive });
    onTestFinished(() => hold.end(new Error('The case ended')));
    return notices;
}

/** Moves the clock to `atMs` after `T0` in quarter-second steps, the last at `atMs`, running each tab's due work at each. */
async function runTabsUntil(tabs: readonly InboundTestRuntime[], atMs: number): Promise<void> {
    const fromMs = Date.now() - T0;
    for (let nowMs = fromMs; nowMs < atMs + 250; nowMs += 250) {
        for (const tab of tabs) {
            setPageTime(tab, Math.min(nowMs, atMs));
            await runInboundWorkDueNow(tab);
        }
    }
}

/**
 * When the lease of the claim that holds a delivery ends, after `T0`, as its row states it: one lease after the claim's
 * start, rounded up to the millisecond, so up to a millisecond past the handler's first clock reading.
 */
async function readLeaseEndMs(page: InboundTestRuntime): Promise<number> {
    const rows = await readInboundTestWorkRows(page.stores);
    const [leaseUntilMs, ...others] = rows.flatMap((row) => row.leaseUntilMs === undefined ? [] : [row.leaseUntilMs]);
    if (leaseUntilMs === undefined || others.length > 0) {
        throw new Error('The page does not hold exactly one claim');
    }
    return leaseUntilMs - T0;
}

async function readEndedForGood(page: InboundTestRuntime): Promise<readonly string[]> {
    const rows = await readInboundTestWorkRows(page.stores);
    return rows.flatMap((row) => row.entry.status === EntityStatus.FAILED || row.entry.status === EntityStatus.NON_RETRYABLE ? [row.effectId] : []);
}

describe('a session whose app holds a copy past the copy\'s lifetime', () => {
    // Ruled 2026-12-18, "Wait up to the claim": a claim on a session's delivery that would cross the copy's lifetime keeps
    // the copy until the claim's lease ends, never later. While the claim lasts nothing is told of the copy and the copy after it waits.

    it.each(STORAGES)('on %s, completes the copy the handler returns after its lifetime, then delivers 3', async (storage) => {
        const hold = createHold(2);
        const notices = createHoldingPage(`held-single-lane-${storage}`, storage, hold);
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        setPageTime(notices.page, 3_750);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 7_750);
        expect(hold.claimedAtMs()).toBe(3_750);
        expect(notices.heard).toEqual([1, 2]);
        hold.end();
        await runUntil(notices.page, 8_250);
        expect(notices.heard).toEqual([1, 2, 'handled 2', 3]);
        await runUntil(notices.page, 20_000, 1_000);

        expect(notices.heard).toEqual([1, 2, 'handled 2', 3]);
    });

    // The page keeps an owner row 1 s past its admission and a track's progress 1 s past its last write, and no other
    // copy outlives 2 to keep either: the claim keeps both as long as the copy's slot, so the late return commits.
    it.each(STORAGES)('on %s, keeps rows the page keeps for less than the lease as long as the claim', async (storage) => {
        const hold = createHold(2);
        const notices = createHoldingPage(`held-short-rows-${storage}`, storage, hold, {
            retention: { msgOwnerTtlMs: 1_000 },
            orderingTrackTtlMs: 1_000
        });
        await admit(notices.page, { seq: 1, priorSeq: 0, ttlMs: 1_000 });
        await runUntil(notices.page, 0);
        setPageTime(notices.page, 3_750);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await runUntil(notices.page, 7_750);
        hold.end();
        await runUntil(notices.page, 8_250);
        expect(notices.heard).toEqual([1, 2, 'handled 2']);
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 8_750);

        expect(notices.heard).toEqual([1, 2, 'handled 2', 3]);
    });

    // A volatile store, which a browser keeps in memory alone: its owner row lasts the copy's lifetime and 30 s after it,
    // past the lease, so the claim keeps the rest.
    it('on a volatile store, completes the copy the handler returns after its lifetime, then delivers 3', async () => {
        const hold = createHold(2);
        const notices = createHoldingPage('held-volatile', 'memory', hold, { storeDurability: 'volatile' });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        setPageTime(notices.page, 3_750);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 7_750);
        hold.end();
        await runUntil(notices.page, 20_000, 1_000);

        expect(notices.heard).toEqual([1, 2, 'handled 2', 3]);
    });

    it.each(STORAGES)('on %s, tells nothing of the copy while another tab holds it, and hands 3 once it returns', async (storage) => {
        const hold = createHold(2);
        const holding = createHoldingPage(`held-two-lanes-${storage}`, storage, hold);
        await admit(holding.page, { seq: 1, priorSeq: 0 });
        await admit(holding.page, { seq: 2, priorSeq: 1, ttlMs: 2_000 });
        await runUntil(holding.page, 0);
        expect(hold.claimedAtMs()).toBe(0);
        const admitting = createNoticePage(`held-two-lanes-admitting-${storage}`, storage, { tabOf: holding });
        await admit(admitting.page, { seq: 3, priorSeq: 2 });
        await runTabsUntil([admitting.page, holding.page], 9_500);
        expect(holding.heard).toEqual([1, 2]);
        hold.end();
        await runTabsUntil([admitting.page, holding.page], 10_000);

        expect(holding.heard).toEqual([1, 2, 'handled 2', 3]);
    });

    it.each(STORAGES)('on %s, commits the handler\'s late return and tells nothing, with no copy after it', async (storage) => {
        const hold = createHold(2);
        const notices = createHoldingPage(`held-late-return-${storage}`, storage, hold);
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        setPageTime(notices.page, 3_750);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await runUntil(notices.page, 7_750);
        hold.end();
        await runUntil(notices.page, 3_750 + AL_INBOUND_WORK_LEASE_MS + 5_000, 1_000);
        expect(notices.heard).toEqual([1, 2, 'handled 2']);
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, Date.now() - T0 + 500);

        expect(notices.heard).toEqual([1, 2, 'handled 2', 3]);
    });

    // The tab that holds 2 dies in its handler once its lease is written, a second before 2's slot ends: no code of its
    // runs again. A second tab of the page tells 2 unfinished when the dead tab's lease ends, at most one lease after its
    // claim, and hands 2 to no one again.
    it.each(STORAGES)('on %s, tells the copy a dead tab held unfinished at that tab\'s lease end, then delivers 3', async (storage) => {
        const hold = createHold(2);
        const dying = createHoldingPage(`held-dead-holder-${storage}`, storage, hold);
        await admit(dying.page, { seq: 1, priorSeq: 0 });
        await runUntil(dying.page, 0);
        setPageTime(dying.page, 3_750);
        await admit(dying.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(dying.page, { seq: 3, priorSeq: 2 });
        await runUntil(dying.page, 5_000 - AL_SESSION_DELIVERY_LEASE_MARGIN_MS);
        const leaseEndMs = await readLeaseEndMs(dying.page);
        expect(leaseEndMs - hold.claimedAtMs()).toBeLessThanOrEqual(AL_INBOUND_WORK_LEASE_MS + 1);
        const living = createNoticePage(`held-dead-holder-living-${storage}`, storage, { tabOf: dying });
        await runTabsUntil([living.page], leaseEndMs - 1);
        expect(dying.heard).toEqual([1, 2]);
        await runTabsUntil([living.page], leaseEndMs);
        expect(dying.heard).toEqual([1, 2, 'delivery-unfinished 2-2', 3]);
        await runTabsUntil([living.page], leaseEndMs + AL_INBOUND_WORK_LEASE_MS);

        expect(dying.heard).toEqual([1, 2, 'delivery-unfinished 2-2', 3]);
        expect(await readEndedForGood(living.page)).toEqual([]);
    });

    // The tab dies in its handler before its lease is due: no lease is written, so 2's slot ends with its lifetime, at 5 s,
    // where a second tab tells it expired and delivers 3, sooner than the lease would have ended. The lease keeps a copy
    // only for a handler that still runs.
    it.each(STORAGES)('on %s, tells the copy a tab died holding before its lease expired at its lifetime\'s end, then delivers 3', async (storage) => {
        const hold = createHold(2);
        const dying = createHoldingPage(`held-dead-early-${storage}`, storage, hold);
        await admit(dying.page, { seq: 1, priorSeq: 0 });
        await runUntil(dying.page, 0);
        setPageTime(dying.page, 3_750);
        await admit(dying.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(dying.page, { seq: 3, priorSeq: 2 });
        await runUntil(dying.page, 3_750);
        expect(hold.claimedAtMs()).toBe(3_750);
        const living = createNoticePage(`held-dead-early-living-${storage}`, storage, { tabOf: dying });
        await runTabsUntil([living.page], 4_750);
        expect(dying.heard).toEqual([1, 2]);
        await runTabsUntil([living.page], 5_000);
        expect(dying.heard).toEqual([1, 2, 'held-message-expired 2-2', 3]);
        await runTabsUntil([living.page], 3_750 + AL_INBOUND_WORK_LEASE_MS + 1_000);

        expect(dying.heard).toEqual([1, 2, 'held-message-expired 2-2', 3]);
        expect(await readEndedForGood(living.page)).toEqual([]);
    });
});

describe('a session whose app holds a copy that names no lifetime past its slot\'s end', () => {
    // The page keeps a copy that names no lifetime for 5 s: its slot ends then, inside the claim on 2 made at 0, and the
    // claim keeps it until the lease ends, as it keeps a copy's lifetime. 3 is admitted at 4.5 s, so its slot outlives 2's.
    const retention = { durableEffectTtlMs: 5_000 };

    it.each(STORAGES)('on %s, with one tab, completes the copy the handler returns after its slot\'s end, then delivers 3', async (storage) => {
        const hold = createHold(2);
        const notices = createHoldingPage(`held-no-lifetime-one-tab-${storage}`, storage, hold, { retention });
        await admit(notices.page, { seq: 1, priorSeq: 0, ttlMs: null });
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await runUntil(notices.page, 4_500);
        await admit(notices.page, { seq: 3, priorSeq: 2, ttlMs: null });
        await runUntil(notices.page, 7_500);
        expect(hold.claimedAtMs()).toBe(0);
        expect(notices.heard).toEqual([1, 2]);
        hold.end();
        await runUntil(notices.page, 12_000);

        expect(notices.heard).toEqual([1, 2, 'handled 2', 3]);
    });

    it.each(STORAGES)('on %s, with two tabs, tells nothing of the copy and hands 3 to no one while the claim lasts', async (storage) => {
        const hold = createHold(2);
        const holding = createHoldingPage(`held-no-lifetime-two-tabs-${storage}`, storage, hold, { retention });
        await admit(holding.page, { seq: 1, priorSeq: 0, ttlMs: null });
        await admit(holding.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await runUntil(holding.page, 0);
        const admitting = createNoticePage(`held-no-lifetime-two-tabs-admitting-${storage}`, storage, {
            tabOf: holding
        });
        setPageTime(admitting.page, 4_500);
        await admit(admitting.page, { seq: 3, priorSeq: 2, ttlMs: null });
        await runTabsUntil([admitting.page, holding.page], 7_500);
        expect(holding.heard).toEqual([1, 2]);
        hold.end();
        await runTabsUntil([admitting.page, holding.page], 12_000);

        expect(holding.heard).toEqual([1, 2, 'handled 2', 3]);
    });
});

describe('a session whose tab dies holding a copy that names no lifetime', () => {
    // As above, the page keeps a copy that names no lifetime for 5 s, and 2 is claimed at 0. 3 arrives once 2's slot has
    // ended but before 2's lease ends, so 3's slot outlives that lease.
    const retention = { durableEffectTtlMs: 5_000 };

    it.each(STORAGES)('on %s, once the lease is written, tells it lost at the lease end, then delivers 3', async (storage) => {
        const hold = createHold(2);
        const dying = createHoldingPage(`held-no-lifetime-dead-${storage}`, storage, hold, { retention });
        await admit(dying.page, { seq: 1, priorSeq: 0, ttlMs: null });
        await runUntil(dying.page, 0);
        await admit(dying.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await runUntil(dying.page, 5_000 - AL_SESSION_DELIVERY_LEASE_MARGIN_MS);
        const leaseEndMs = await readLeaseEndMs(dying.page);
        const living = createNoticePage(`held-no-lifetime-dead-living-${storage}`, storage, { tabOf: dying });
        await runTabsUntil([living.page], 8_000);
        await admit(living.page, { seq: 3, priorSeq: 2, ttlMs: null });
        await runTabsUntil([living.page], leaseEndMs - 1);
        expect(dying.heard).toEqual([1, 2]);
        await runTabsUntil([living.page], leaseEndMs + 250);

        expect(dying.heard).toEqual([1, 2, 'held-message-lost 2-2', 3]);
    });

    it.each(STORAGES)('on %s, before the lease is written, tells it lost at its slot\'s end, then delivers 3', async (storage) => {
        const hold = createHold(2);
        const dying = createHoldingPage(`held-no-lifetime-dead-early-${storage}`, storage, hold, { retention });
        await admit(dying.page, { seq: 1, priorSeq: 0, ttlMs: null });
        await runUntil(dying.page, 0);
        await admit(dying.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await runUntil(dying.page, 0);
        const living = createNoticePage(`held-no-lifetime-dead-early-living-${storage}`, storage, { tabOf: dying });
        setPageTime(living.page, 4_500);
        await admit(living.page, { seq: 3, priorSeq: 2, ttlMs: null });
        await runTabsUntil([living.page], 4_750);
        expect(dying.heard).toEqual([1, 2]);
        await runTabsUntil([living.page], 5_000);

        expect(dying.heard).toEqual([1, 2, 'held-message-lost 2-2', 3]);
    });
});

describe('a session whose app holds a copy for longer than the page\'s lease on it', () => {
    // The stated limit of that ruling, as on main: a claim is never renewed, so a handler slower than the lease is not waited for
    // past it, and its return, 15 s after the claim, changes nothing. The copy's lifetime ended inside the lease. A second
    // tab tells the copy unfinished and delivers 3 at the lease's end, while the handler still runs. A tab alone runs no work
    // while its handler runs: once it returns, the copy, whose slot ended with the lease, is told unfinished, then 3 delivered.
    const handlerMs = 15_000;

    it.each(STORAGES)('on %s, with one tab, tells it unfinished and delivers 3 once the handler returns', async (storage) => {
        const hold = createHold(2);
        const notices = createHoldingPage(`held-slow-one-tab-${storage}`, storage, hold);
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        setPageTime(notices.page, 3_750);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 3_750);
        const leaseEndMs = await readLeaseEndMs(notices.page);
        await runTabsUntil([notices.page], leaseEndMs - 1);
        expect(notices.heard).toEqual([1, 2]);
        await runTabsUntil([notices.page], 3_750 + handlerMs - 250);
        expect(notices.heard).toEqual([1, 2]);
        hold.end();
        await runUntil(notices.page, 3_750 + handlerMs + 5_000);

        expect(notices.heard).toEqual([1, 2, 'handled 2', 'delivery-unfinished 2-2', 3]);
        expect(await readEndedForGood(notices.page)).toEqual([]);
    });

    it.each(STORAGES)('on %s, with two tabs, tells it unfinished and delivers 3 at the lease end', async (storage) => {
        const hold = createHold(2);
        const holding = createHoldingPage(`held-slow-two-tabs-${storage}`, storage, hold);
        await admit(holding.page, { seq: 1, priorSeq: 0 });
        await runUntil(holding.page, 0);
        setPageTime(holding.page, 3_750);
        await admit(holding.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(holding.page, { seq: 3, priorSeq: 2 });
        await runUntil(holding.page, 3_750);
        const other = createNoticePage(`held-slow-two-tabs-other-${storage}`, storage, { tabOf: holding });
        const leaseEndMs = await readLeaseEndMs(holding.page);
        await runTabsUntil([other.page, holding.page], leaseEndMs - 1);
        expect(holding.heard).toEqual([1, 2]);
        await runTabsUntil([other.page, holding.page], leaseEndMs);
        expect(holding.heard).toEqual([1, 2, 'delivery-unfinished 2-2', 3]);
        await runTabsUntil([other.page, holding.page], 3_750 + handlerMs - 250);
        hold.end();
        await runTabsUntil([other.page, holding.page], 3_750 + handlerMs + 5_000);

        expect(holding.heard).toEqual([1, 2, 'delivery-unfinished 2-2', 3, 'handled 2']);
        expect(await readEndedForGood(holding.page)).toEqual([]);
    });
});

describe('a session whose app holds a copy whose lifetime the lease does not cross', () => {
    it.each(STORAGES)('on %s, with a lifetime past the lease end, keeps the copy as it was', async (storage) => {
        const leases: number[] = [];
        const hold = createHold(2);
        const notices = createHoldingPage(`held-long-lifetime-${storage}`, storage, hold, {
            overrides: {
                commitDeliveryLease: async (commit, lease) => {
                    leases.push(lease.untilMs);
                    return await commit(lease);
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 60_000 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 4_000);
        hold.end();
        await runUntil(notices.page, 4_500);

        expect(notices.heard).toEqual([1, 2, 'handled 2', 3]);
        expect(leases).toEqual([]);
    });

    it.each(STORAGES)('on %s, with no lifetime, keeps the copy as it was', async (storage) => {
        const leases: number[] = [];
        const hold = createHold(2);
        const notices = createHoldingPage(`held-no-lifetime-${storage}`, storage, hold, {
            overrides: {
                commitDeliveryLease: async (commit, lease) => {
                    leases.push(lease.untilMs);
                    return await commit(lease);
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0, ttlMs: null });
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await admit(notices.page, { seq: 3, priorSeq: 2, ttlMs: null });
        await runUntil(notices.page, 4_000);
        hold.end();
        await runUntil(notices.page, 4_500);

        expect(notices.heard).toEqual([1, 2, 'handled 2', 3]);
        expect(leases).toEqual([]);
    });
});

describe('a session whose claim on a copy is written once the copy\'s slot has ended', () => {
    // 2 is claimed at 3.75 s with less than the margin left of its lifetime, so the claim writes its lease before handing
    // it on. The clock reaches 2's lifetime, 4.5 s, between the claim's check of its time and that write: the slot is gone
    // when the write reads it, so the copy is not handed to the app, and is told expired.
    it.each(STORAGES)('on %s, hands the copy to no one and tells it expired', async (storage) => {
        const reached = { slotEnd: false };
        const notices = createNoticePage(`held-slot-ended-${storage}`, storage, {
            overrides: {
                commitDeliveryLease: async (commit, lease) => {
                    if (!reached.slotEnd) {
                        reached.slotEnd = true;
                        vi.setSystemTime(T0 + 4_500);
                    }
                    return await commit(lease);
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        setPageTime(notices.page, 3_750);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 750 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runInboundWorkDueNow(notices.page);
        expect(reached.slotEnd).toBe(true);
        await runUntil(notices.page, 7_000);

        expect(notices.heard).toEqual([1, 'held-message-expired 2-2', 3]);
    });
});

describe('a session whose claim cannot write what keeps the copy past its lifetime', () => {
    // 2 is claimed with less than the margin left of its lifetime, and every write of its lease is lost: the copy is
    // handed to no one, its row ends with its lifetime, and it is told expired, as one never handed.
    it.each(STORAGES)('on %s, hands the copy to no one and tells it expired', async (storage) => {
        const lost = { writes: 0 };
        const notices = createNoticePage(`held-lease-lost-${storage}`, storage, {
            overrides: {
                commitDeliveryLease: async () => {
                    lost.writes += 1;
                    return 'conflict';
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        setPageTime(notices.page, 3_750);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 750 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 7_000);

        expect(lost.writes).toBeGreaterThan(0);
        expect(notices.heard).toEqual([1, 'held-message-expired 2-2', 3]);
    });
});

describe('a session whose app fails a copy that a claim keeps past its lifetime', () => {
    // Each claim keeps the copy until its own lease ends: a retry claimed before the lifetime ended, as the first. A retry
    // due after it is claimed by no one: the copy's row ends with its lifetime, and the copy is told unfinished once the
    // slot the last claim kept ends.
    it.each(STORAGES)('on %s, completes the retry the handler returns after the lifetime, then delivers 3', async (storage) => {
        const handed = { attempts: 0 };
        const hold = createHold(2);
        const failing = createNoticePage(`held-retry-${storage}`, storage, {
            receive: async (msg, heard) => {
                if (msg.ordering?.seq !== 2) {
                    return;
                }
                handed.attempts += 1;
                if (handed.attempts === 1) {
                    throw new Error('The app failed on this message');
                }
                await hold.receive(msg, heard);
            }
        });
        onTestFinished(() => hold.end(new Error('The case ended')));
        await admit(failing.page, { seq: 1, priorSeq: 0 });
        await runUntil(failing.page, 0);
        setPageTime(failing.page, 4_500);
        await admit(failing.page, { seq: 2, priorSeq: 1, ttlMs: 750 });
        await admit(failing.page, { seq: 3, priorSeq: 2 });
        await runUntil(failing.page, 4_750);
        expect(handed.attempts).toBe(2);
        expect(hold.claimedAtMs()).toBe(4_750);
        await runUntil(failing.page, 9_000);
        expect(failing.heard).toEqual([1, 2, 2]);
        hold.end();
        await runUntil(failing.page, 9_500);

        expect(failing.heard).toEqual([1, 2, 2, 'handled 2', 3]);
    });

    it.each(STORAGES)('on %s, hands a copy its handler fails after its lifetime to no one again, and tells it unfinished', async (storage) => {
        const handed = { attempts: 0 };
        const hold = createHold(2);
        const failing = createNoticePage(`held-fails-late-${storage}`, storage, {
            receive: async (msg, heard) => {
                if (msg.ordering?.seq !== 2) {
                    return;
                }
                handed.attempts += 1;
                await hold.receive(msg, heard);
                throw new Error('The app failed on this message');
            }
        });
        onTestFinished(() => hold.end(new Error('The case ended')));
        await admit(failing.page, { seq: 1, priorSeq: 0 });
        await runUntil(failing.page, 0);
        setPageTime(failing.page, 3_750);
        await admit(failing.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(failing.page, { seq: 3, priorSeq: 2 });
        await runUntil(failing.page, 3_750);
        const leaseEndMs = await readLeaseEndMs(failing.page);
        await runUntil(failing.page, 7_750);
        hold.end();
        await runTabsUntil([failing.page], leaseEndMs - 1);
        expect(failing.heard).toEqual([1, 2, 'handled 2']);
        await runTabsUntil([failing.page], leaseEndMs + 250);

        expect(failing.heard).toEqual([1, 2, 'handled 2', 'delivery-unfinished 2-2', 3]);
        expect(handed.attempts).toBe(1);
        expect(await readEndedForGood(failing.page)).toEqual([]);
    });
});

/** Resolves once the case lets the held lease write go on; `started` resolves when the write begins. */
interface HeldWrite {
    readonly started: Promise<void>;
    readonly release: () => void;
    readonly commitDeliveryLease: NonNullable<NonNullable<NoticePageInput['overrides']>['commitDeliveryLease']>;
    readonly writes: () => number;
}

function createHeldWrite(): HeldWrite {
    const state = { writes: 0, start: () => undefined as void, release: () => undefined as void };
    const started = new Promise<void>((resolve) => {
        state.start = resolve;
    });
    const released = new Promise<void>((resolve) => {
        state.release = resolve;
    });
    return {
        started,
        release: () => state.release(),
        commitDeliveryLease: async (commit, lease) => {
            state.writes += 1;
            state.start();
            await released;
            return await commit(lease);
        },
        writes: () => state.writes
    };
}

describe('a session whose claim writes its lease only while the app still holds the copy', () => {
    // 2 is claimed at 3.75 s and its lifetime ends at 5 s: its lease is due a margin before then, at 4 s.
    const leaseDueMs = 5_000 - AL_SESSION_DELIVERY_LEASE_MARGIN_MS;

    it.each(STORAGES)('on %s, writes no lease for a copy the handler returns before it is due', async (storage) => {
        const leases: number[] = [];
        const hold = createHold(2);
        const notices = createHoldingPage(`lease-not-due-${storage}`, storage, hold, {
            overrides: {
                commitDeliveryLease: async (commit, lease) => {
                    leases.push(lease.untilMs);
                    return await commit(lease);
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        setPageTime(notices.page, 3_750);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, leaseDueMs - 250);
        hold.end();
        await runUntil(notices.page, 7_000);

        expect(notices.heard).toEqual([1, 2, 'handled 2', 3]);
        expect(leases).toEqual([]);
    });

    // Each attempt of the lease's write loses until the fourth: a write the page loses while it holds the copy is made
    // again while the slot lasts, so a second tab tells nothing of 2 and waits with 3.
    it.each(STORAGES)('on %s, writes again a lease whose write loses, and keeps the copy', async (storage) => {
        const attempts = { made: 0 };
        const hold = createHold(2);
        const holding = createHoldingPage(`lease-lost-then-kept-${storage}`, storage, hold, {
            overrides: {
                commitDeliveryLease: async (commit, lease) => {
                    attempts.made += 1;
                    return attempts.made <= 3 ? 'conflict' : await commit(lease);
                }
            }
        });
        await admit(holding.page, { seq: 1, priorSeq: 0 });
        await runUntil(holding.page, 0);
        setPageTime(holding.page, 3_750);
        await admit(holding.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(holding.page, { seq: 3, priorSeq: 2 });
        await runUntil(holding.page, leaseDueMs);
        expect(attempts.made).toBe(4);
        const other = createNoticePage(`lease-lost-then-kept-other-${storage}`, storage, { tabOf: holding });
        await runTabsUntil([other.page, holding.page], 9_500);
        expect(holding.heard).toEqual([1, 2]);
        hold.end();
        await runTabsUntil([other.page, holding.page], 10_000);

        expect(holding.heard).toEqual([1, 2, 'handled 2', 3]);
    });

    // The lease's write finds the slot gone: the page writes it once, and the copy ends with its slot.
    it.each(STORAGES)('on %s, writes no lease again once its write finds the slot gone', async (storage) => {
        const attempts: number[] = [];
        const hold = createHold(2);
        const holding = createHoldingPage(`lease-gone-${storage}`, storage, hold, {
            overrides: {
                commitDeliveryLease: async () => {
                    attempts.push(Date.now() - T0);
                    vi.setSystemTime(Date.now() + 100);
                    return 'gone';
                }
            }
        });
        await admit(holding.page, { seq: 1, priorSeq: 0 });
        await runUntil(holding.page, 0);
        setPageTime(holding.page, 3_750);
        await admit(holding.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(holding.page, { seq: 3, priorSeq: 2 });
        await runUntil(holding.page, leaseDueMs);
        hold.end();
        await runUntil(holding.page, 7_000);

        expect(attempts).toEqual([leaseDueMs]);
        expect(holding.heard).toEqual([1, 2, 'handled 2', 3]);
    });

    // A store that throws on the lease's write leaves the copy to end with its slot; the app's return still completes 2,
    // which is delivered once and not recorded as a handler that threw.
    it.each(STORAGES)('on %s, completes a copy whose lease write throws, and delivers it once', async (storage) => {
        const hold = createHold(2);
        const notices = createHoldingPage(`lease-throws-${storage}`, storage, hold, {
            overrides: {
                commitDeliveryLease: async () => {
                    throw new Error('The store failed');
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        setPageTime(notices.page, 3_750);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, leaseDueMs);
        hold.end();
        await runUntil(notices.page, 30_000);

        expect(notices.heard).toEqual([1, 2, 'handled 2', 3]);
    });

    // Every attempt of the lease's write loses, each a tenth of a second on: the page begins no attempts once the slot has
    // ended, and the copy ends with its slot, as a page that cannot run then. A second tab tells 2 expired and delivers 3
    // while the handler holds 2. Past 20 attempts the store answers `gone`, so a page that kept writing ends the case.
    it.each(STORAGES)('on %s, stops writing a lease whose write loses once the slot ends, and leaves the copy to end with it', async (storage) => {
        const attempts: number[] = [];
        const hold = createHold(2);
        const holding = createHoldingPage(`lease-lost-to-slot-end-${storage}`, storage, hold, {
            overrides: {
                commitDeliveryLease: async () => {
                    attempts.push(Date.now() - T0);
                    vi.setSystemTime(Date.now() + 100);
                    return attempts.length > 20 ? 'gone' : 'conflict';
                }
            }
        });
        await admit(holding.page, { seq: 1, priorSeq: 0 });
        await runUntil(holding.page, 0);
        setPageTime(holding.page, 3_750);
        await admit(holding.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(holding.page, { seq: 3, priorSeq: 2 });
        await runUntil(holding.page, leaseDueMs);
        // Three attempts at once each time, the last three begun at 4.9 s, before the slot ended.
        expect(attempts).toEqual(Array.from({ length: 12 }, (_, index) => leaseDueMs + index * 100));
        const other = createNoticePage(`lease-lost-to-slot-end-other-${storage}`, storage, { tabOf: holding });
        await runTabsUntil([other.page], 5_250);
        expect(holding.heard).toEqual([1, 2, 'held-message-expired 2-2', 3]);
        hold.end();
        await runTabsUntil([other.page, holding.page], 6_000);

        expect(holding.heard).toEqual([1, 2, 'held-message-expired 2-2', 3, 'handled 2']);
    });

    it.each(STORAGES)('on %s, completes a copy returned while its lease is being written after the write, with nothing told', async (storage) => {
        const write = createHeldWrite();
        const hold = createHold(2);
        const notices = createHoldingPage(`lease-racing-return-${storage}`, storage, hold, {
            overrides: { commitDeliveryLease: write.commitDeliveryLease }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        setPageTime(notices.page, 3_750);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, leaseDueMs - 250);
        setPageTime(notices.page, leaseDueMs);
        const running = runInboundWorkDueNow(notices.page);
        await write.started;
        hold.end();
        await runInboundWorkDueNow(notices.page);
        expect(notices.heard).toEqual([1, 2, 'handled 2']);
        write.release();
        await running;
        await runUntil(notices.page, 7_000);

        expect(notices.heard).toEqual([1, 2, 'handled 2', 3]);
        expect(write.writes()).toBe(1);
    });

    // The lease's first attempt waits until the handler has returned, and all three lose: the copy is no longer held, so
    // the page does not write the lease again.
    it.each(STORAGES)('on %s, does not write again a lease whose write loses once the handler has returned', async (storage) => {
        const write = createHeldWrite();
        const attempts = { made: 0 };
        const hold = createHold(2);
        const notices = createHoldingPage(`lease-lost-after-return-${storage}`, storage, hold, {
            overrides: {
                commitDeliveryLease: async (commit, lease) => {
                    attempts.made += 1;
                    await write.commitDeliveryLease(async () => 'conflict', lease);
                    return 'conflict';
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        setPageTime(notices.page, 3_750);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, leaseDueMs - 250);
        setPageTime(notices.page, leaseDueMs);
        const running = runInboundWorkDueNow(notices.page);
        await write.started;
        hold.end();
        write.release();
        await running;
        await runUntil(notices.page, 4_750);

        expect(attempts.made).toBe(3);
        expect(notices.heard).toEqual([1, 2, 'handled 2', 3]);
    });

    it.each(STORAGES)('on %s, tells nothing to a second tab that looks while the lease is being written', async (storage) => {
        const write = createHeldWrite();
        const hold = createHold(2);
        const holding = createHoldingPage(`lease-looked-at-${storage}`, storage, hold, {
            overrides: { commitDeliveryLease: write.commitDeliveryLease }
        });
        await admit(holding.page, { seq: 1, priorSeq: 0 });
        await runUntil(holding.page, 0);
        setPageTime(holding.page, 3_750);
        await admit(holding.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(holding.page, { seq: 3, priorSeq: 2 });
        await runUntil(holding.page, leaseDueMs - 250);
        const other = createNoticePage(`lease-looked-at-other-${storage}`, storage, { tabOf: holding });
        setPageTime(holding.page, leaseDueMs);
        const running = runInboundWorkDueNow(holding.page);
        await write.started;
        await runTabsUntil([other.page], 4_750);
        expect(holding.heard).toEqual([1, 2]);
        write.release();
        await running;
        await runTabsUntil([other.page, holding.page], 9_500);
        expect(holding.heard).toEqual([1, 2]);
        hold.end();
        await runTabsUntil([other.page, holding.page], 10_000);

        expect(holding.heard).toEqual([1, 2, 'handled 2', 3]);
    });
});

describe('a session whose page cannot run before the held copy\'s slot ends', () => {
    // A stated limit: the lease is written by a timer of the page, so a page that runs nothing from the claim until past
    // the copy's slot, as one whose handler blocks the thread, writes none.

    it.each(STORAGES)('on %s, with two tabs, the other tells the copy expired and delivers 3 while the app still holds it', async (storage) => {
        const hold = createHold(2);
        const holding = createHoldingPage(`lease-blocked-two-tabs-${storage}`, storage, hold);
        await admit(holding.page, { seq: 1, priorSeq: 0 });
        await runUntil(holding.page, 0);
        setPageTime(holding.page, 3_750);
        await admit(holding.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(holding.page, { seq: 3, priorSeq: 2 });
        await runUntil(holding.page, 3_750);
        const other = createNoticePage(`lease-blocked-two-tabs-other-${storage}`, storage, { tabOf: holding });
        await runTabsUntil([other.page], 5_000);
        expect(holding.heard).toEqual([1, 2, 'held-message-expired 2-2', 3]);
        setPageTime(holding.page, 7_000);
        hold.end();
        await runTabsUntil([other.page, holding.page], 9_000);

        expect(holding.heard).toEqual([1, 2, 'held-message-expired 2-2', 3, 'handled 2']);
        expect(await readEndedForGood(holding.page)).toEqual([]);
    });

    // A single tab whose handler blocks the thread until 7 s completes 2 then, after its slot ended: the app is told 2
    // expired after it handled it, then hears 3.
    it.each(STORAGES)('on %s, with one tab whose handler blocks past the slot\'s end, tells the handled copy expired, then delivers 3', async (storage) => {
        const notices = createNoticePage(`lease-blocked-one-tab-${storage}`, storage, {
            receive: async (msg, heard) => {
                if (msg.ordering?.seq === 2) {
                    vi.setSystemTime(T0 + 7_000);
                    heard.push('handled 2');
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        setPageTime(notices.page, 3_750);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 3_750);
        await runUntil(notices.page, 9_000);

        expect(notices.heard).toEqual([1, 2, 'handled 2', 'held-message-expired 2-2', 3]);
    });
});
