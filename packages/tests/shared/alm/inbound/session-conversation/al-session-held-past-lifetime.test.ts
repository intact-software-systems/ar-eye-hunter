import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_INBOUND_WORK_LEASE_MS } from '@shared/alm/inbound/al-inbound-work-entry.ts';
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

    // The tab that holds 2 dies in its handler: no code of its runs again. A second tab of the page tells 2 unfinished when
    // the dead tab's lease ends, at most one lease after its claim, and hands 2 to no one again.
    it.each(STORAGES)('on %s, tells the copy a dead tab held unfinished at that tab\'s lease end, then delivers 3', async (storage) => {
        const hold = createHold(2);
        const dying = createHoldingPage(`held-dead-holder-${storage}`, storage, hold);
        await admit(dying.page, { seq: 1, priorSeq: 0 });
        await runUntil(dying.page, 0);
        setPageTime(dying.page, 3_750);
        await admit(dying.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(dying.page, { seq: 3, priorSeq: 2 });
        await runUntil(dying.page, 3_750);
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
    // The clock reaches 2's lifetime, 5 s, between the claim's check of its time and the write that keeps the copy: the
    // slot is gone when the write reads it, so the copy is not handed to the app, and is told expired.
    it.each(STORAGES)('on %s, hands the copy to no one and tells it expired', async (storage) => {
        const reached = { slotEnd: false };
        const notices = createNoticePage(`held-slot-ended-${storage}`, storage, {
            overrides: {
                commitDeliveryLease: async (commit, lease) => {
                    if (!reached.slotEnd) {
                        reached.slotEnd = true;
                        vi.setSystemTime(T0 + 5_000);
                    }
                    return await commit(lease);
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        setPageTime(notices.page, 3_750);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runInboundWorkDueNow(notices.page);
        expect(reached.slotEnd).toBe(true);
        await runUntil(notices.page, 7_000);

        expect(notices.heard).toEqual([1, 'held-message-expired 2-2', 3]);
    });
});

describe('a session whose claim cannot write what keeps the copy past its lifetime', () => {
    // Every write of 2's lease is lost: the copy is handed to no one, its row ends with its lifetime, and it is told
    // expired, as one never handed.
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
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_250 });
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
