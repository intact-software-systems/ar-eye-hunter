import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { NonRetryableException } from '@shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import { DEFAULT_RESOURCE_INBOX_RETRY_POLICY } from '@shared/queuebox/ResourceInboxRetryPolicy.ts';

import '../../../../setup-browser-indexeddb.ts';
import type { ALRuntimeStoreRetentionConfig } from '@shared/alm/ALStoreRetention.ts';
import { AL_INBOUND_WORK_LEASE_MS } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { readInboundTestWorkDueLaterAtMs } from '../../../wait-for-al-inbound-work.ts';
import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    type CreateInboundTestRuntimeInput,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../../inbound-runtime-test-fixture.ts';
import { session, type SessionCopy } from '../session-copies.ts';
import { toToldSkipListener, type ToldSkip } from '../told-skip-port.ts';
import { overrideAdmissionStore, STORAGES, T0, type AdmissionStoreOverrides } from './session-look-pages.ts';

/**
 * What the app heard, in order: a delivery by its sequence, a notice by its reason and range, or a resynchronization the
 * page asked of its sender.
 */
type Heard = number | `${ToldSkip['reason']} ${number}-${number}` | 'resync';

interface NoticePage {
    readonly page: InboundTestRuntime;
    readonly heard: Heard[];
    listening: boolean;
}

/**
 * The case that owns the faked clock, and the case each page was opened in. Vitest does not stop a case past its time
 * limit, so such a case's next clock step throws instead of moving the clock of the case after it.
 */
const clockOwner = { case: 0 };
const pageCases = new WeakMap<InboundTestRuntime, number>();

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
});

afterEach(() => {
    clockOwner.case += 1;
    vi.useRealTimers();
});

/** Moves the clock to `atMs` after `T0` for the case that opened `page`, while that case runs. */
function setPageTime(page: InboundTestRuntime, atMs: number): void {
    if (pageCases.get(page) !== clockOwner.case) {
        throw new Error('The case that opened this page ended; its clock no longer moves');
    }
    vi.setSystemTime(T0 + atMs);
}

interface NoticePageInput {
    readonly overrides?: AdmissionStoreOverrides;
    /** Absent, every copy is planned as the policy plans it. */
    readonly plan?: CreateInboundTestRuntimeInput['plan'];
    /** Absent keeps the default retention. */
    readonly retention?: ALRuntimeStoreRetentionConfig;
    /** Absent keeps the fixture's. */
    readonly orderingTrackTtlMs?: number;
    /** Absent, the app takes every copy it is handed; called once the copy is heard, so a throw fails the delivery. */
    readonly receive?: (msg: ALMessage) => Promise<void>;
    readonly verifyPublicationProof?: CreateInboundTestRuntimeInput['verifyPublicationProof'];
    /** Absent opens a page on its own stores; else a second tab of this page, on its stores, its app hearing as it does. */
    readonly tabOf?: NoticePage;
}

function createNoticePage(name: string, storage: InboundTestStorage, input: NoticePageInput = {}): NoticePage {
    const heard: Heard[] = input.tabOf?.heard ?? [];
    const state: { listening: boolean; } = { listening: true };
    const page = createInboundTestRuntime({
        stores: input.tabOf?.page.stores ?? overrideAdmissionStore(
            createInboundTestStores({
                namespace: name,
                storage,
                observer: createPassThroughIndexedDbOperationObserver(),
                dbName: `${name}-${crypto.randomUUID()}`,
                ...(input.retention === undefined ? {} : { retention: input.retention }),
                ...(input.orderingTrackTtlMs === undefined ? {} : { orderingTrackTtlMs: input.orderingTrackTtlMs })
            }),
            input.overrides ?? {}
        ),
        ...(input.plan === undefined ? {} : { plan: input.plan }),
        ...(input.verifyPublicationProof === undefined ? {} : { verifyPublicationProof: input.verifyPublicationProof }),
        carrier: 'ws',
        effectWorkerId: name,
        random: () => 0,
        canDispatchMessage: () => state.listening,
        gateDispatch: async (msg: ALMessage) => {
            heard.push(msg.ordering!.seq!);
            await input.receive?.(msg);
        },
        onResyncRequired: () => {
            heard.push('resync');
        },
        ...toToldSkipListener((skip) => {
            heard.push(`${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`);
        })
    });
    pageCases.set(page, clockOwner.case);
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

/** Moves the clock to `atMs` after `T0` in steps of `stepMs`, a quarter second unless named, running the due work at each. */
async function runUntil(page: InboundTestRuntime, atMs: number, stepMs = 250): Promise<void> {
    for (let nowMs = Date.now() - T0; nowMs <= atMs; nowMs += stepMs) {
        setPageTime(page, nowMs);
        await runInboundWorkDueNow(page);
    }
}

/**
 * Runs the page's work until `atMs` after `T0`, moving the clock straight to each time a row comes due, or a quarter
 * second while a claimed row runs on, until nothing comes due by then for two seconds or `isDone` holds: a delivery's
 * retries wait up to 30 s each, and nothing else happens between them.
 */
async function runEachDue(page: InboundTestRuntime, atMs: number, isDone: () => boolean = () => false): Promise<void> {
    let idleMs = 0;
    while (!isDone() && Date.now() - T0 <= atMs && idleMs < 2_000) {
        await runInboundWorkDueNow(page);
        const dueAtMs = await readInboundTestWorkDueLaterAtMs(page.stores.workQueue);
        idleMs = dueAtMs === undefined ? idleMs + 250 : 0;
        setPageTime(page, (dueAtMs ?? Date.now() + 250) - T0);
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

describe('a session whose look reads the track after the clock moved past a copy\'s lifetime', () => {
    // 1's lifetime ends at 1 s and 2's at 1.1 s; the look 1's end brings reads the track at 1.2 s, when both slots
    // have ended at their lifetimes. Each is told expired: it was not the page's retention that ended first.
    it.each(STORAGES)('on %s, tells each copy whose slot ended at its lifetime expired', async (storage) => {
        const clock = { movedAtLook: false };
        const notices = createNoticePage(`notices-look-clock-moved-${storage}`, storage, {
            overrides: {
                readOrderingTrack: async (read, input) => {
                    if (!clock.movedAtLook && Date.now() - T0 >= 1_000) {
                        clock.movedAtLook = true;
                        vi.setSystemTime(T0 + 1_200);
                    }
                    return await read(input);
                }
            }
        });
        notices.listening = false;
        await admit(notices.page, { seq: 1, priorSeq: 0, ttlMs: 1_000 });
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 1_100 });
        await runUntil(notices.page, 1_000);
        expect(clock.movedAtLook).toBe(true);
        notices.listening = true;
        await runUntil(notices.page, 3_000);

        expect(notices.heard).toEqual(['held-message-expired 1-1', 'held-message-expired 2-2']);
    });
});

describe('a session whose look loses the commits that would store an expired copy\'s notice', () => {
    // The gap rule sweep's one seed 17: chat-2's 16 expired as the app listened again while the look's commits were
    // refused; 9-15 were told and 17 delivered, stepping over 16's gone slot before any look stored its notice.
    it.each(STORAGES)('on %s, delivers no copy after it until it is told', async (storage) => {
        const losing = { expired: false };
        const notices = createNoticePage(`notices-lost-expired-${storage}`, storage, {
            overrides: {
                commitConversationStep: async (commit, step) =>
                    losing.expired && JSON.stringify(step).includes('held-message-expired') ? 'conflict' : await commit(step)
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        notices.listening = false;
        await admit(notices.page, { seq: 2, priorSeq: 1 });
        await admit(notices.page, { seq: 3, priorSeq: 2, ttlMs: 10_000 });
        await admit(notices.page, { seq: 4, priorSeq: 3 });
        await runUntil(notices.page, 9_750);
        losing.expired = true;
        vi.setSystemTime(T0 + 10_000);
        notices.listening = true;
        await runUntil(notices.page, 12_000);
        losing.expired = false;
        await runUntil(notices.page, 14_000);

        expect(notices.heard).toEqual([1, 2, 'held-message-expired 3-3', 4]);
    });
});

describe('a session whose page refuses a copy at its delivery and loses that completion\'s writes', () => {
    // The review's Q1: the completion is handed back after its lost writes and the refusal decided again; the app is told
    // of the refused copy once, in its place, however often its completion is tried.
    it.each(STORAGES)('on %s, tells the refused copy once, then delivers the copy after it', async (storage) => {
        const losing = { completions: 0 };
        const refusing = { seq: 0 };
        const notices = createNoticePage(`notices-refused-lost-${storage}`, storage, {
            overrides: {
                commitDeliveryCompletion: async (commit, completion) =>
                    completion.seq === refusing.seq && losing.completions-- > 0 ? 'conflict' : await commit(completion)
            },
            plan: (plan, msg) =>
                msg.ordering?.seq === refusing.seq
                    ? { ...plan, dropReason: 'membership-fenced: left the room', dropReasonCode: 'membership-fenced' }
                    : plan
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await admit(notices.page, { seq: 2, priorSeq: 1 });
        refusing.seq = 2;
        losing.completions = 5;
        await runUntil(notices.page, 20_000);

        expect(notices.heard).toEqual([1, 'held-message-refused 2-2', 3]);
    });
});

describe('a session whose page cannot finish delivering a copy', () => {
    // D1's ruling: the page cannot tell why a delivery ended for good, so each such end is told with one reason, true of
    // all: the delivery could not be finished, and the app may have received the copy. The conversation goes on.
    const attempts = DEFAULT_RESOURCE_INBOX_RETRY_POLICY.maxAttempts;

    it.each(STORAGES)('on %s, tells a copy whose handler refuses it for good unfinished, then delivers 3', async (storage) => {
        const notices = createNoticePage(`notices-unfinished-refused-${storage}`, storage, {
            receive: async (msg) => {
                if (msg.ordering?.seq === 2) {
                    throw new NonRetryableException('The app cannot take this message');
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 2, priorSeq: 1 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await runUntil(notices.page, 5_000);

        expect(notices.heard).toEqual([1, 2, 'delivery-unfinished 2-2', 3]);
    });

    it.each(STORAGES)('on %s, tells a copy whose handler throws on every attempt unfinished, then delivers 3', async (storage) => {
        const notices = createNoticePage(`notices-unfinished-throws-${storage}`, storage, {
            receive: async (msg) => {
                if (msg.ordering?.seq === 2) {
                    throw new Error('The app failed on this message');
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await admit(notices.page, { seq: 3, priorSeq: 2, ttlMs: null });
        await runEachDue(notices.page, 600_000);

        expect(notices.heard).toEqual([1, ...Array.from({ length: attempts }, () => 2), 'delivery-unfinished 2-2', 3]);
    });

    it.each(STORAGES)('on %s, tells a copy whose completion is never stored unfinished, then delivers 3', async (storage) => {
        const notices = createNoticePage(`notices-unfinished-unstored-${storage}`, storage, {
            overrides: {
                commitDeliveryCompletion: async (commit, completion) =>
                    completion.seq === 2 && completion.dropped === null ? 'conflict' : await commit(completion)
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await admit(notices.page, { seq: 3, priorSeq: 2, ttlMs: null });
        await runEachDue(notices.page, 600_000);

        expect(notices.heard).toEqual([1, ...Array.from({ length: attempts }, () => 2), 'delivery-unfinished 2-2', 3]);
    });

    // The tab that holds 2's last attempt dies in its handler: no code of its runs again, and its lease runs out. A
    // second tab of the page finds the row ended for good by that lease alone.
    it.each(STORAGES)('on %s, tells a copy whose last holder died unfinished, then delivers 3', async (storage) => {
        const handed: { attempts: number; tabClosed: (error: Error) => void; } = { attempts: 0, tabClosed: () => undefined };
        const dying = createNoticePage(`notices-unfinished-died-${storage}`, storage, {
            receive: async (msg) => {
                if (msg.ordering?.seq !== 2) {
                    return;
                }
                handed.attempts += 1;
                if (handed.attempts < attempts) {
                    throw new Error('The app failed on this message');
                }
                await new Promise<never>((_, reject) => {
                    handed.tabClosed = reject;
                });
            }
        });
        await admit(dying.page, { seq: 1, priorSeq: 0 });
        await runUntil(dying.page, 0);
        await admit(dying.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await admit(dying.page, { seq: 3, priorSeq: 2, ttlMs: null });
        await runEachDue(dying.page, 600_000, () => handed.attempts === attempts);
        expect(handed.attempts).toBe(attempts);
        const living = createNoticePage(`notices-unfinished-living-${storage}`, storage, { tabOf: dying });
        onTestFinished(() => handed.tabClosed(new Error('The tab is gone')));
        try {
            await runUntil(living.page, Date.now() - T0 + AL_INBOUND_WORK_LEASE_MS + 2_000, 1_000);

            expect(dying.heard).toEqual([1, ...Array.from({ length: attempts }, () => 2), 'delivery-unfinished 2-2', 3]);
        }
        finally {
            // Only so the test's teardown can dispose the dead tab's runtime.
            handed.tabClosed(new Error('The tab is gone'));
        }
    });

    // The page's own check refuses 2 at its delivery, after its admission: its row ends unretryable, unheard by the app.
    it.each(STORAGES)('on %s, tells a copy the page refuses for good at its delivery unfinished, then 3', async (storage) => {
        const refusing = { seq: 0 };
        const notices = createNoticePage(`notices-unfinished-page-refused-${storage}`, storage, {
            verifyPublicationProof: async (msg) => {
                if (msg.ordering?.seq === refusing.seq) {
                    throw new NonRetryableException('The publication proof no longer verifies');
                }
                return true;
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        notices.listening = false;
        await admit(notices.page, { seq: 2, priorSeq: 1 });
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        refusing.seq = 2;
        notices.listening = true;
        await runUntil(notices.page, 5_000);

        expect(notices.heard).toEqual([1, 'delivery-unfinished 2-2', 3]);
    });
});

describe('a session whose page cannot finish delivering a copy that nothing follows yet', () => {
    // The stated limit of D1: only the delivery after a copy reads that its row ended for good. With none, the copy is
    // told as its slot's end decides, by its lifetime, or lost once the page no longer keeps it.
    function createRefusingPage(name: string, storage: InboundTestStorage, retention?: ALRuntimeStoreRetentionConfig): NoticePage {
        return createNoticePage(name, storage, {
            ...(retention === undefined ? {} : { retention }),
            receive: async (msg) => {
                if (msg.ordering?.seq === 2) {
                    throw new NonRetryableException('The app cannot take this message');
                }
            }
        });
    }

    it.each(STORAGES)('on %s, tells a copy with a lifetime expired at its lifetime\'s end', async (storage) => {
        const notices = createRefusingPage(`notices-unfinished-alone-lifetime-${storage}`, storage);
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: 10_000 });
        await runUntil(notices.page, 9_750);
        expect(notices.heard).toEqual([1, 2]);
        await runUntil(notices.page, 10_250);

        expect(notices.heard).toEqual([1, 2, 'held-message-expired 2-2']);
    });

    it.each(STORAGES)('on %s, tells a copy with no lifetime unfinished when the copy after it arrives', async (storage) => {
        const notices = createRefusingPage(`notices-unfinished-alone-then-next-${storage}`, storage);
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await runUntil(notices.page, 30_000, 1_000);
        expect(notices.heard).toEqual([1, 2]);
        await admit(notices.page, { seq: 3, priorSeq: 2, ttlMs: null });
        await runUntil(notices.page, 31_000);

        expect(notices.heard).toEqual([1, 2, 'delivery-unfinished 2-2', 3]);
    });

    it.each(STORAGES)('on %s, tells a copy with no lifetime lost at its slot\'s end when nothing follows', async (storage) => {
        // The page keeps a delivery 5 s, its slot as long.
        const notices = createRefusingPage(`notices-unfinished-alone-lost-${storage}`, storage, {
            durableEffectTtlMs: 5_000,
            bufferedMessageTtlMs: 20_000
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await runUntil(notices.page, 4_750);
        expect(notices.heard).toEqual([1, 2]);
        await runUntil(notices.page, 6_000);

        expect(notices.heard).toEqual([1, 2, 'held-message-lost 2-2']);
    });
});

describe('a session on a record that contradicts itself, where a newer copy of a key deleted the sequence a copy names', () => {
    // D1103's input at a session: two copies name 3 for this receiver, and the newer copy of 3's key deletes it. Each
    // copy is told once, the deleted one replaced, and nothing asks the sender to resynchronize (amendment 10).
    /** A copy's sequence, the prior its record names, and its supersedence key if it has one. */
    type Arrival = readonly [seq: number, priorSeq: number, supersedenceKey?: string];
    const inputs: readonly { readonly name: string; readonly arrivals: readonly Arrival[]; }[] = [
        { name: 'the copy naming 3 arrives before the copy that deletes it', arrivals: [[1, 0], [3, 2, 'feed'], [5, 3], [6, 3, 'feed'], [2, 1]] },
        { name: 'the copy naming 3 arrives after the copy that deletes it', arrivals: [[1, 0], [3, 2, 'feed'], [6, 3, 'feed'], [5, 3], [2, 1]] },
        { name: 'three copies name 3', arrivals: [[1, 0], [3, 2, 'feed'], [5, 3], [4, 3], [6, 3, 'feed'], [2, 1]] }
    ];

    it.each(inputs.flatMap((input) => STORAGES.map((storage) => ({ ...input, storage }))))(
        'on $storage, tells each copy once: $name',
        async ({ arrivals, storage }) => {
            const notices = createNoticePage(`notices-contradicting-${arrivals.length}-${storage}`, storage);
            for (const [seq, priorSeq, supersedenceKey] of arrivals) {
                await admit(notices.page, { seq, priorSeq, ...(supersedenceKey === undefined ? {} : { supersedenceKey }) });
                await runUntil(notices.page, Date.now() - T0 + 250);
            }
            // Past the longest a gap may wait, so a copy left held would be told or delivered by then.
            await runUntil(notices.page, 12_000, 1_000);

            const delivered = arrivals.map(([seq]) => seq).filter((seq) => seq !== 3).sort((left, right) => left - right);
            expect(notices.heard).toEqual([1, 2, 'held-message-replaced 3-3', ...delivered.slice(2)]);
        }
    );
});

describe('a session whose refused copy completes after its record\'s last write ended', () => {
    // The page keeps a record 1 s after its last write, at 0; 2's refused completion loses every attempt before 5 s. The
    // record names 2 and 3 until their slots end, so the completion still finds it and stores 2's notice there.
    it.each(STORAGES)('on %s, tells the refused copy in its place, then delivers the copy after it', async (storage) => {
        const refusing = { seq: 0 };
        const notices = createNoticePage(`notices-refused-record-kept-${storage}`, storage, {
            orderingTrackTtlMs: 1_000,
            overrides: {
                commitDeliveryCompletion: async (commit, completion) =>
                    completion.seq === refusing.seq && Date.now() - T0 < 5_000 ? 'conflict' : await commit(completion)
            },
            plan: (plan, msg) =>
                msg.ordering?.seq === refusing.seq
                    ? { ...plan, dropReason: 'membership-fenced: left the room', dropReasonCode: 'membership-fenced' }
                    : plan
        });
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 0);
        await admit(notices.page, { seq: 3, priorSeq: 2 });
        await admit(notices.page, { seq: 2, priorSeq: 1 });
        refusing.seq = 2;
        await runUntil(notices.page, 20_000);

        expect(notices.heard).toEqual([1, 'held-message-refused 2-2', 3]);
    });
});

describe('a session whose page keeps a copy that names no lifetime for less time than the app takes to listen', () => {
    // Its rows end at the page's retention while its lifetime never does; nothing arrives after it.
    const retention = { durableEffectTtlMs: 500, bufferedMessageTtlMs: 20_000 };

    it.each(STORAGES)('on %s, tells each copy lost once its rows end, with no further arrival', async (storage) => {
        const notices = createNoticePage(`notices-retention-ended-${storage}`, storage, { retention });
        notices.listening = false;
        await admit(notices.page, { seq: 1, priorSeq: 0, ttlMs: null });
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await runUntil(notices.page, 1_000);
        notices.listening = true;
        await runUntil(notices.page, 5_000);

        expect(notices.heard).toEqual(['held-message-lost 1-1', 'held-message-lost 2-2']);
    });

    // 2 is held behind 1 longer than the page keeps a delivery, and released when 1 arrives: its time counts from there.
    it.each(STORAGES)('on %s, tells a held copy lost once its release ends, not its hold', async (storage) => {
        const notices = createNoticePage(`notices-release-ended-${storage}`, storage, { retention });
        notices.listening = false;
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await runUntil(notices.page, 3_000);
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 4_000);
        notices.listening = true;
        await runUntil(notices.page, 8_000);

        expect(notices.heard).toEqual([1, 'held-message-lost 2-2']);
    });

    // A look gives the gap at 1 up and releases 2; the app stops listening as that look commits. 2's release row ends
    // 500 ms later, so it is told lost then, not when its hold would have ended.
    it.each(STORAGES)('on %s, tells a copy a look released lost once its release ends, not its hold', async (storage) => {
        const app: { notices: NoticePage | null; released: boolean; } = { notices: null, released: false };
        const notices = createNoticePage(`notices-look-release-ended-${storage}`, storage, {
            retention,
            overrides: {
                commitConversationStep: async (commit, step) => {
                    const status = await commit(step);
                    if (status === 'committed' && !app.released && step.mutations.some((each) => each.kind === 'set-buffered')) {
                        app.released = true;
                        if (app.notices !== null) {
                            app.notices.listening = false;
                        }
                    }
                    return status;
                }
            }
        });
        app.notices = notices;
        await admit(notices.page, { seq: 2, priorSeq: 1, ttlMs: null });
        await runUntil(notices.page, 12_000);
        expect(app.released).toBe(true);
        notices.listening = true;
        await runUntil(notices.page, 15_000);

        expect(notices.heard).toEqual(['started-here 1-1', 'held-message-lost 2-2']);
    });

    // The look its rows' end brings forgets the delivered copy for good: no list after it looks again.
    it.each(STORAGES)('on %s, looks no more once a delivered copy is forgotten', async (storage) => {
        const reads = { trackKeys: [] as string[] };
        const notices = createNoticePage(`notices-delivered-forgotten-${storage}`, storage, {
            retention,
            overrides: {
                readOrderingTrack: async (read, input) => {
                    reads.trackKeys.push(input.trackKey);
                    return await read(input);
                }
            }
        });
        await admit(notices.page, { seq: 1, priorSeq: 0, ttlMs: null });
        await runUntil(notices.page, 2_000);
        reads.trackKeys.length = 0;
        await runUntil(notices.page, 20_000);

        expect(notices.heard).toEqual([1]);
        expect(reads.trackKeys).toEqual([]);
    });
});

describe('a session that records a copy from a second carrier on a released copy\'s slot', () => {
    // 2 names no lifetime and asks a receipt; held behind 1, released when 1 arrives, its release row ends 500 ms later.
    // A copy of 2 over WS after the release is recorded on its slot, which must not outlive the release row it names.
    const retention = { durableEffectTtlMs: 500, bufferedMessageTtlMs: 20_000 };

    it.each(STORAGES)('on %s, tells it lost once its release ends, reading the track on no wake after', async (storage) => {
        const reads = { trackKeys: [] as string[] };
        const notices = createNoticePage(`notices-recorded-on-release-${storage}`, storage, {
            retention,
            overrides: {
                readOrderingTrack: async (read, input) => {
                    reads.trackKeys.push(input.trackKey);
                    return await read(input);
                }
            }
        });
        notices.listening = false;
        const held = session({ orderingKey: 'chat', seq: 2, priorSeq: 1, ttlMs: null, receipted: true });
        await notices.page.runtime.admitIncomingMessage(held, { kind: 'rtc-peer', peerId: INBOUND_TEST_SENDER_PEER_ID });
        await runUntil(notices.page, 1_000);
        await admit(notices.page, { seq: 1, priorSeq: 0 });
        await runUntil(notices.page, 1_250);
        await notices.page.runtime.admitIncomingMessage(held, INBOUND_TEST_SOURCE);
        await runUntil(notices.page, 2_000);
        reads.trackKeys.length = 0;
        // Every 10 ms up to the list at 3 s, which looks again on its own schedule.
        for (let atMs = 2_000; atMs < 3_000; atMs += 10) {
            setPageTime(notices.page, atMs);
            await runInboundWorkDueNow(notices.page);
        }
        expect(reads.trackKeys).toEqual([]);
        notices.listening = true;
        await runUntil(notices.page, 6_000);

        expect(notices.heard).toEqual([1, 'held-message-lost 2-2']);
    });
});
