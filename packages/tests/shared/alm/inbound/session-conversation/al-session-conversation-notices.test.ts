import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import '../../../../setup-browser-indexeddb.ts';
import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../../inbound-runtime-test-fixture.ts';
import { session, type SessionCopy } from '../session-copies.ts';
import { toToldSkipListener, type ToldSkip } from '../told-skip-port.ts';
import { overrideAdmissionStore, STORAGES, T0, type AdmissionStoreOverrides } from './session-look-pages.ts';

/** What the app heard, in order: a delivery by its sequence, or a notice by its reason and range. */
type Heard = number | `${ToldSkip['reason']} ${number}-${number}`;

interface NoticePage {
    readonly page: InboundTestRuntime;
    readonly heard: Heard[];
    listening: boolean;
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
});

afterEach(() => {
    vi.useRealTimers();
});

function createNoticePage(name: string, storage: InboundTestStorage, overrides: AdmissionStoreOverrides = {}): NoticePage {
    const heard: Heard[] = [];
    const state: { listening: boolean; } = { listening: true };
    const page = createInboundTestRuntime({
        stores: overrideAdmissionStore(
            createInboundTestStores({
                namespace: name,
                storage,
                observer: createPassThroughIndexedDbOperationObserver(),
                dbName: `${name}-${crypto.randomUUID()}`
            }),
            overrides
        ),
        carrier: 'ws',
        effectWorkerId: name,
        random: () => 0,
        canDispatchMessage: () => state.listening,
        gateDispatch: async (msg: ALMessage) => {
            heard.push(msg.ordering!.seq!);
        },
        ...toToldSkipListener((skip) => {
            heard.push(`${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`);
        })
    });
    return {
        page,
        heard,
        get listening() {
            return state.listening;
        },
        set listening(listening: boolean) {
            state.listening = listening;
        }
    };
}

async function admit(page: InboundTestRuntime, copy: Omit<SessionCopy, 'orderingKey'>): Promise<void> {
    await page.runtime.admitIncomingMessage(session({ orderingKey: 'chat', ...copy }), INBOUND_TEST_SOURCE);
}

async function admitInOrder(page: InboundTestRuntime, fromSeq: number, throughSeq: number): Promise<void> {
    for (let seq = fromSeq; seq <= throughSeq; seq += 1) {
        await admit(page, { seq, priorSeq: seq - 1 });
    }
}

/** Moves the clock to `atMs` after `T0` in steps of `stepMs`, a quarter second unless named, running the page's due work at each. */
async function runUntil(page: InboundTestRuntime, atMs: number, stepMs = 250): Promise<void> {
    for (let nowMs = Date.now() - T0; nowMs <= atMs; nowMs += stepMs) {
        vi.setSystemTime(T0 + nowMs);
        await runInboundWorkDueNow(page);
    }
}

describe('a session that passes a held copy whose lifetime ended', () => {
    // Amendment 10: 2 went to others, so 4 waits on 3, which expires before the gap at 1 fills.
    it.each(STORAGES)('on %s, delivers 1, tells 3 expired, then delivers 4', async (storage) => {
        const { page, heard } = createNoticePage(`notices-expired-${storage}`, storage);
        await admit(page, { seq: 3, priorSeq: 1, ttlMs: 1_000 });
        await admit(page, { seq: 4, priorSeq: 3 });
        await runUntil(page, 2_000);
        await admit(page, { seq: 1, priorSeq: 0 });
        await runUntil(page, 3_000);

        expect(heard).toEqual([1, 'held-message-expired 3-3', 4]);
    });

    // The diagnosis's lanes .35 seed 4: 16 and 21 went to others; 17 and 19 expire behind the gap at 13.
    it.each(STORAGES)('on %s, delivers every held copy that lived and tells each that expired, in order', async (storage) => {
        const { page, heard } = createNoticePage(`notices-held-run-${storage}`, storage);
        await admitInOrder(page, 1, 12);
        await admit(page, { seq: 17, priorSeq: 15, ttlMs: 2_000 });
        await admit(page, { seq: 18, priorSeq: 17 });
        await admit(page, { seq: 19, priorSeq: 18, ttlMs: 2_000 });
        await admit(page, { seq: 20, priorSeq: 19 });
        await admit(page, { seq: 22, priorSeq: 20 });
        await admit(page, { seq: 23, priorSeq: 22 });
        await runUntil(page, 4_000);
        await admitInOrder(page, 13, 15);
        await runUntil(page, 5_000);

        expect(heard).toEqual([
            ...Array.from({ length: 15 }, (_, index) => index + 1),
            'held-message-expired 17-17',
            18,
            'held-message-expired 19-19',
            20,
            22,
            23
        ]);
    });
});

describe('a session whose held copy a newer copy of its key replaces', () => {
    // The gap rule test's one seed 1: 7 was held behind the gap at 6 and replaced by 8; it was told expired.
    it.each(STORAGES)('on %s, delivers 2, tells 3 replaced, then delivers 4', async (storage) => {
        const { page, heard } = createNoticePage(`notices-replaced-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2, supersedenceKey: 'cursor' });
        await admit(page, { seq: 4, priorSeq: 3, supersedenceKey: 'cursor' });
        await runUntil(page, 1_000);
        await admit(page, { seq: 2, priorSeq: 1 });
        await runUntil(page, 2_000);

        expect(heard).toEqual([1, 2, 'held-message-replaced 3-3', 4]);
    });

    it.each(STORAGES)('on %s, tells 2 given up and 3 replaced, then delivers 4', async (storage) => {
        const { page, heard } = createNoticePage(`notices-replaced-given-up-${storage}`, storage);
        await admit(page, { seq: 1, priorSeq: 0 });
        await admit(page, { seq: 3, priorSeq: 2, supersedenceKey: 'cursor' });
        await admit(page, { seq: 4, priorSeq: 3, supersedenceKey: 'cursor' });
        await runUntil(page, 12_000);

        expect(heard).toEqual([1, 'gave-up 2-2', 'held-message-replaced 3-3', 4]);
    });

    // A replaceable first copy starts its conversation at once; a newer copy of its key replaces it before its delivery.
    it.each(STORAGES)('on %s, tells a copy replaced before its delivery as replaced, not refused', async (storage) => {
        const { page, heard } = createNoticePage(`notices-replaced-at-delivery-${storage}`, storage);
        await admit(page, { seq: 2, priorSeq: 1, supersedenceKey: 'cursor' });
        await admit(page, { seq: 3, priorSeq: 2, supersedenceKey: 'cursor' });
        await runUntil(page, 1_000);

        expect(heard).toEqual(['started-here 1-1', 'held-message-replaced 2-2', 3]);
    });
});

describe('a session whose app does not listen while an in-order copy expires', () => {
    // The diagnosis's one seed 3: 9 expires undelivered, and the copies after it are owed all the same.
    it.each(STORAGES)('on %s, tells it expired and delivers the copies after it once the app listens', async (storage) => {
        const notices = createNoticePage(`notices-unheard-${storage}`, storage);
        await admitInOrder(notices.page, 1, 8);
        await runUntil(notices.page, 0);
        notices.listening = false;
        await admit(notices.page, { seq: 9, priorSeq: 8, ttlMs: 1_000 });
        await runUntil(notices.page, 2_000);
        notices.listening = true;
        await admitInOrder(notices.page, 10, 14);
        await runUntil(notices.page, 3_000);

        expect(notices.heard).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 'held-message-expired 9-9', 10, 11, 12, 13, 14]);
    });
});

describe('a session whose look loses the commits that would store an expired copy\'s notice', () => {
    // The gap rule sweep's one seed 17: chat-2's 16 expired as the app listened again while the look's commits were
    // refused; 9-15 were told and 17 delivered, stepping over 16's gone slot before any look stored its notice.
    it.each(STORAGES)('on %s, delivers no copy after it until it is told', async (storage) => {
        const losing = { expired: false };
        const notices = createNoticePage(`notices-lost-expired-${storage}`, storage, {
            commitConversationStep: async (commit, step) =>
                losing.expired && JSON.stringify(step).includes('held-message-expired') ? 'conflict' : await commit(step)
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        notices.listening = false;
        await admit(notices.page, { seq: 2, priorSeq: 1 });
        await admit(notices.page, { seq: 3, priorSeq: 2, ttlMs: 10_000 });
        await admit(notices.page, { seq: 4, priorSeq: 3 });
        // While a delivery is refused or waits, its row stays due and each pass runs the engine to its round limit, so
        // the case passes time in few steps: nothing else is due before 10 s, and after its first lost commit a look loses
        // the next a second later.
        vi.setSystemTime(T0 + 9_750);
        await runInboundWorkDueNow(notices.page);
        losing.expired = true;
        vi.setSystemTime(T0 + 10_000);
        notices.listening = true;
        await runUntil(notices.page, 11_000, 1_000);
        losing.expired = false;
        await runUntil(notices.page, 14_000, 1_000);

        expect(notices.heard).toEqual([1, 2, 'held-message-expired 3-3', 4]);
    });
});
