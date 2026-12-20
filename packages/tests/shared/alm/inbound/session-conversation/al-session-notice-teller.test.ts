import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type {
    ALInboundAdmissionObservations,
    ALInboundCommitBundle,
    ALInboundOrderingTrackRead
} from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundOrderingSkip } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import { toALSessionConversationRead } from '@shared/alm/inbound/session-conversation/al-session-conversation-read.ts';
import type { ALSessionConversation } from '@shared/alm/inbound/session-conversation/al-session-conversation.ts';
import { ALSessionNoticeTeller } from '@shared/alm/inbound/session-conversation/al-session-notice-teller.ts';
import {
    AL_SESSION_TELLING_LEASE_MS,
    computeALSessionTelling
} from '@shared/alm/inbound/session-conversation/compute-al-session-telling.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import '../../../../setup-browser-indexeddb.ts';
import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    type CreateInboundTestRuntimeInput,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../../inbound-runtime-test-fixture.ts';
import { session, type SessionCopy } from '../session-copies.ts';
import { overrideAdmissionStore, STORAGES, T0 } from './session-look-pages.ts';

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
});

afterEach(() => {
    vi.useRealTimers();
});

type LaneInput = Pick<CreateInboundTestRuntimeInput, 'onOrderingSkip' | 'stores' | 'effectWorkerId'>;

function createLane(input: LaneInput, delivered: number[]): InboundTestRuntime {
    return createInboundTestRuntime({
        ...input,
        carrier: 'ws',
        random: () => 0,
        canDispatchMessage: () => true,
        gateDispatch: async (msg: ALMessage) => {
            delivered.push(msg.ordering!.seq!);
        }
    });
}

function createStores(name: string, storage: InboundTestStorage) {
    return createInboundTestStores({
        namespace: name,
        storage,
        observer: createPassThroughIndexedDbOperationObserver(),
        dbName: `${name}-${crypto.randomUUID()}`
    });
}

async function admit(lane: InboundTestRuntime, copy: Omit<SessionCopy, 'orderingKey'>): Promise<void> {
    await lane.runtime.admitIncomingMessage(session({ orderingKey: 'chat', ...copy }), INBOUND_TEST_SOURCE);
}

/** Moves the clock to `atMs` after `T0` in quarter seconds, running every lane's due work at each. */
async function runUntil(lanes: readonly InboundTestRuntime[], atMs: number): Promise<void> {
    for (let nowMs = Date.now() - T0; nowMs <= atMs; nowMs += 250) {
        vi.setSystemTime(T0 + nowMs);
        for (const lane of lanes) {
            await runInboundWorkDueNow(lane);
        }
    }
}

/** Amendment 10's conversation: 1 is late, 3 expires behind it, so 3 is told and 4 delivered after it. */
async function sendExpiringBehindLateCopy(lanes: readonly InboundTestRuntime[]): Promise<void> {
    const [first] = lanes;
    await admit(first!, { seq: 3, priorSeq: 1, ttlMs: 1_000 });
    await admit(first!, { seq: 4, priorSeq: 3 });
    await runUntil(lanes, 2_000);
    await admit(first!, { seq: 1, priorSeq: 0 });
    await runUntil(lanes, 3_000);
}

const EXPIRED_3: Pick<ALInboundOrderingSkip, 'fromSeq' | 'throughSeq' | 'reason'> = {
    fromSeq: 3,
    throughSeq: 3,
    reason: 'held-message-expired'
};

describe('a session that tells its app a skip', () => {
    it.each(STORAGES)('on %s, counts a skip whose listener threw as told, reports it, and goes on delivering', async (storage) => {
        const delivered: number[] = [];
        const heard: ALInboundOrderingSkip[] = [];
        const lane = createLane({
            stores: createStores(`teller-throws-${storage}`, storage),
            effectWorkerId: 'lane',
            onOrderingSkip: (skip) => {
                heard.push(skip);
                throw new Error('the app failed');
            }
        }, delivered);

        await sendExpiringBehindLateCopy([lane]);

        expect(heard).toEqual([expect.objectContaining(EXPIRED_3)]);
        expect(delivered).toEqual([1, 4]);
        expect(lane.diagnostics.filter((event) => event.kind === 'ordering-skip-listener-failed')).toEqual([{
            kind: 'ordering-skip-listener-failed',
            workerId: 'lane',
            skip: expect.objectContaining(EXPIRED_3),
            error: 'the app failed'
        }]);
    });

    it.each(STORAGES)('on %s, drops and reports a skip no listener hears, and goes on delivering', async (storage) => {
        const delivered: number[] = [];
        const lane = createLane({ stores: createStores(`teller-unheard-${storage}`, storage), effectWorkerId: 'lane' }, delivered);

        await sendExpiringBehindLateCopy([lane]);

        expect(delivered).toEqual([1, 4]);
        expect(lane.diagnostics.filter((event) => event.kind === 'ordering-skip-dropped')).toEqual([{
            kind: 'ordering-skip-dropped',
            workerId: 'lane',
            skip: expect.objectContaining(EXPIRED_3)
        }]);
    });

    it.each(STORAGES)('on %s, tells a skip once across two lanes of one store, which both look', async (storage) => {
        const stores = createStores(`teller-two-lanes-${storage}`, storage);
        const delivered: number[] = [];
        const heard: string[] = [];
        const lanes = ['ws-lane', 'rtc-lane'].map((effectWorkerId) =>
            createLane({ stores, effectWorkerId, onOrderingSkip: (skip) => heard.push(`${effectWorkerId} ${skip.fromSeq}`) }, delivered)
        );

        await sendExpiringBehindLateCopy(lanes);

        expect(heard).toHaveLength(1);
        expect(delivered).toEqual([1, 4]);
    });
});

describe('a conversation whose notice cannot be told', () => {
    // Item 6: its look throws and its commits are refused; the other conversation's notice is told and its copies
    // delivered all the same, and its own are told once its store answers again.
    it.each(STORAGES)('on %s, holds back no other conversation\'s notice or deliveries', async (storage) => {
        const failing = { bad: true };
        const heard: string[] = [];
        const stores = overrideAdmissionStore(createStores(`teller-blocked-${storage}`, storage), {
            readOrderingTrack: async (read, input) => {
                if (failing.bad && input.message.msgId.startsWith('bad-')) {
                    throw new Error('look read throws');
                }
                return await read(input);
            },
            commitConversationStep: async (commit, step) =>
                failing.bad && JSON.stringify(step).includes('"orderingKey":"bad"') ? 'conflict' : await commit(step)
        });
        const lane = createInboundTestRuntime({
            stores,
            carrier: 'ws',
            effectWorkerId: 'lane',
            random: () => 0,
            canDispatchMessage: () => true,
            gateDispatch: async (msg: ALMessage) => {
                heard.push(`${msg.ordering!.orderingKey} ${msg.ordering!.seq!}`);
            },
            onOrderingSkip: (skip) => heard.push(`${skip.orderingKey} ${skip.reason} ${skip.fromSeq}`)
        });
        for (const orderingKey of ['bad', 'good']) {
            await lane.runtime.admitIncomingMessage(session({ orderingKey, seq: 3, priorSeq: 1, ttlMs: 1_000 }), INBOUND_TEST_SOURCE);
            await lane.runtime.admitIncomingMessage(session({ orderingKey, seq: 4, priorSeq: 3 }), INBOUND_TEST_SOURCE);
        }
        await runUntil([lane], 2_000);
        for (const orderingKey of ['bad', 'good']) {
            await lane.runtime.admitIncomingMessage(session({ orderingKey, seq: 1, priorSeq: 0 }), INBOUND_TEST_SOURCE);
        }
        await runUntil([lane], 4_000);

        expect(heard.filter((each) => each.startsWith('good'))).toEqual(['good 1', 'good held-message-expired 3', 'good 4']);
        expect(heard.filter((each) => each.startsWith('bad'))).toEqual(['bad 1']);

        failing.bad = false;
        await runUntil([lane], 6_000);
        expect(heard.filter((each) => each.startsWith('bad'))).toEqual(['bad 1', 'bad held-message-expired 3', 'bad 4']);
    });
});

describe('a tab that closes after it told a skip, before it stored that it did', () => {
    // Item 5, tab takeover: two tabs share one store. The first tab's claim holds the notice for its lease; once that
    // ends, the tab left tells it again, so its app hears it once though the store never learned the first telling.
    it.each(STORAGES)('on %s, has the skip told by the other tab once its claim ends', async (storage) => {
        const closed = { first: false };
        const stores = createStores(`teller-takeover-${storage}`, storage);
        const heard: string[] = [];
        const delivered: number[] = [];
        const first = createLane({
            stores: overrideAdmissionStore(stores, {
                commitConversationStep: async (commit, step) => closed.first ? 'conflict' : await commit(step)
            }),
            effectWorkerId: 'first-tab',
            onOrderingSkip: (skip) => {
                heard.push(`first-tab ${skip.reason} ${skip.fromSeq}`);
                closed.first = true;
            }
        }, delivered);
        const second = createLane({
            stores,
            effectWorkerId: 'second-tab',
            onOrderingSkip: (skip) => heard.push(`second-tab ${skip.reason} ${skip.fromSeq}`)
        }, delivered);

        await sendExpiringBehindLateCopy([first]);
        expect(heard).toEqual(['first-tab held-message-expired 3']);
        expect(delivered).toEqual([1]);

        await runUntil([second], 7_000);
        expect(heard).toEqual(['first-tab held-message-expired 3', 'second-tab held-message-expired 3']);
        expect(delivered).toEqual([1, 4]);
    });
});

describe('a lane that keeps running while the removal of a notice it told keeps losing', () => {
    // The removal loses, as when the track's record moves under each attempt, for longer than the claim's lease, and the
    // other tab looks first at each step. The lane runs throughout, so the claim stays its own and the other tab never
    // tells the notice: the gap rule's pages case at seed 31.
    it.each(STORAGES)('on %s, keeps its claim, so the app hears the skip once', async (storage) => {
        const stores = createStores(`teller-removal-loses-${storage}`, storage);
        const heard: string[] = [];
        const delivered: number[] = [];
        const losesUntilMs = T0 + 3_000 + AL_SESSION_TELLING_LEASE_MS * 2;
        const first = createLane({
            stores: overrideAdmissionStore(stores, {
                commitConversationStep: async (commit, step) => {
                    const removes = step.mutations.some((mutation) => mutation.kind === 'set-delivery-progress');
                    return removes && heard.length > 0 && Date.now() < losesUntilMs ? 'conflict' : await commit(step);
                }
            }),
            effectWorkerId: 'first-tab',
            onOrderingSkip: (skip) => heard.push(`first-tab ${skip.reason} ${skip.fromSeq}`)
        }, delivered);
        const second = createLane({
            stores,
            effectWorkerId: 'second-tab',
            onOrderingSkip: (skip) => heard.push(`second-tab ${skip.reason} ${skip.fromSeq}`)
        }, delivered);

        await sendExpiringBehindLateCopy([first]);
        expect(heard).toEqual(['first-tab held-message-expired 3']);

        await runUntil([second, first], losesUntilMs - T0 + 2_000);
        expect({ heard, delivered }).toEqual({ heard: ['first-tab held-message-expired 3'], delivered: [1, 4] });
    });
});

describe('a lane held past its claim between claiming a notice and telling it', () => {
    // A tab frozen after its claim committed: the claim ends, the other lane claims and tells the notice; the frozen lane
    // must not tell it again when it wakes, its claim no longer its own.
    it.each(STORAGES)('on %s, leaves the notice to the lane that claimed it after', async (storage) => {
        const stores = createStores(`teller-held-past-claim-${storage}`, storage);
        const heard: string[] = [];
        const delivered: number[] = [];
        const holding: { second: InboundTestRuntime | undefined; held: boolean; } = { second: undefined, held: false };
        const first = createLane({
            stores: overrideAdmissionStore(stores, {
                commitConversationStep: async (commit, step) => {
                    const status = await commit(step);
                    if (!holding.held && status === 'committed' && JSON.stringify(step).includes('"workerId":"first-tab"')) {
                        holding.held = true;
                        vi.setSystemTime(Date.now() + AL_SESSION_TELLING_LEASE_MS + 1_000);
                        await runInboundWorkDueNow(holding.second!);
                    }
                    return status;
                }
            }),
            effectWorkerId: 'first-tab',
            onOrderingSkip: (skip) => heard.push(`first-tab ${skip.reason} ${skip.fromSeq}`)
        }, delivered);
        holding.second = createLane({
            stores,
            effectWorkerId: 'second-tab',
            onOrderingSkip: (skip) => heard.push(`second-tab ${skip.reason} ${skip.fromSeq}`)
        }, delivered);

        await admit(first, { seq: 3, priorSeq: 1, ttlMs: 1_000 });
        await admit(first, { seq: 4, priorSeq: 3 });
        vi.setSystemTime(T0 + 2_000);
        await runInboundWorkDueNow(first);
        await admit(first, { seq: 1, priorSeq: 0 });
        await runInboundWorkDueNow(first);
        // The clock only moves on from where the held lane left it.
        for (let step = 0; step < 12; step += 1) {
            vi.setSystemTime(Date.now() + 500);
            await runInboundWorkDueNow(first);
            await runInboundWorkDueNow(holding.second);
        }

        expect(holding.held).toBe(true);
        expect(heard).toEqual(['second-tab held-message-expired 3']);
        expect(delivered).toEqual([1, 4]);
    });
});

describe('a lane held past its claim between telling a notice and removing it', () => {
    // A stated limit: telling happens outside the store, so a lane held longer than its claim after it told a notice and
    // before its removal commits lets the other lane claim and tell it again, as a tab that closes there does.
    it.each(STORAGES)('on %s, tells the notice on both lanes', async (storage) => {
        const stores = createStores(`teller-held-after-tell-${storage}`, storage);
        const heard: string[] = [];
        const delivered: number[] = [];
        const holding: { second: InboundTestRuntime | undefined; held: boolean; } = { second: undefined, held: false };
        const first = createLane({
            stores: overrideAdmissionStore(stores, {
                commitConversationStep: async (commit, step) => {
                    const removes = step.mutations.some((mutation) => mutation.kind === 'set-delivery-progress');
                    if (!holding.held && removes && heard.length > 0 && holding.second !== undefined) {
                        holding.held = true;
                        vi.setSystemTime(Date.now() + AL_SESSION_TELLING_LEASE_MS + 1_000);
                        await runInboundWorkDueNow(holding.second);
                    }
                    return await commit(step);
                }
            }),
            effectWorkerId: 'first-tab',
            onOrderingSkip: (skip) => heard.push(`first-tab ${skip.reason} ${skip.fromSeq}`)
        }, delivered);
        const second = createLane({
            stores,
            effectWorkerId: 'second-tab',
            onOrderingSkip: (skip) => heard.push(`second-tab ${skip.reason} ${skip.fromSeq}`)
        }, delivered);
        holding.second = second;

        await admit(first, { seq: 3, priorSeq: 1, ttlMs: 1_000 });
        await admit(first, { seq: 4, priorSeq: 3 });
        vi.setSystemTime(T0 + 2_000);
        await runInboundWorkDueNow(first);
        await admit(first, { seq: 1, priorSeq: 0 });
        await runInboundWorkDueNow(first);
        for (let step = 0; step < 12; step += 1) {
            vi.setSystemTime(Date.now() + 500);
            await runInboundWorkDueNow(first);
            await runInboundWorkDueNow(second);
        }

        expect(holding.held).toBe(true);
        expect({ heard, delivered }).toEqual({
            heard: ['first-tab held-message-expired 3', 'second-tab held-message-expired 3'],
            delivered: [1, 4]
        });
    });
});

describe('a lane whose removal of a notice it told lost, and which another lane removed', () => {
    // The lane holds the notice's key as told; once the record no longer holds that notice, a later notice of the same
    // track and first sequence, as a broken or evicted record's conversation stores anew, is a new one to tell.
    it('tells a later notice of the same track and first sequence', async () => {
        const store = createScriptedTrackStore(toTellingRecord());
        const heard: number[] = [];
        const teller = new ALSessionNoticeTeller({
            admissionStore: store,
            clock: { nowMs: () => Date.now() },
            effectWorkerId: 'lane',
            onOrderingSkip: (skip) => heard.push(skip.fromSeq),
            diagnostics: undefined,
            memory: { rememberLostCommit: () => undefined }
        });

        store.losesRemoval = true;
        await tellDue(teller, store);
        // Another lane removed the notice; the track's conversation stores a new notice of 3.
        store.stored = toTellingRecord();
        store.losesRemoval = false;
        await tellDue(teller, store);

        expect(heard).toEqual([3, 3]);
    });
});

const TRACK_KEY = 'sender:chat';

/** A record whose notice of 3, untold, the lane may tell now. */
function toTellingRecord(): ALSessionConversation {
    return {
        orderingKey: 'chat',
        senderId: 'sender',
        epoch: 0,
        lastContiguousSeq: 3,
        bufferedSeqs: [],
        updatedAtMs: Date.now(),
        arrived: [],
        gaps: [],
        notices: [{
            fromSeq: 3,
            throughSeq: 3,
            reason: 'held-message-expired',
            carrier: 'ws',
            message: { senderId: 'sender', msgId: 'copy-3' },
            telling: null
        }]
    };
}

/** A store of one track's record: a claim commits and is stored; a removal commits, or loses while `losesRemoval`. */
function createScriptedTrackStore(stored: ALSessionConversation) {
    const store = {
        stored,
        losesRemoval: false,
        orderingTrackTtlMs: 60_000,
        readOrderingTrack: async (): Promise<ALInboundOrderingTrackRead> => toTrackRead(store.stored),
        commitConversationStep: async (step: ALInboundCommitBundle): Promise<'committed' | 'conflict'> => {
            const removes = step.mutations.some((mutation) => mutation.kind === 'set-delivery-progress');
            if (removes && store.losesRemoval) {
                return 'conflict';
            }
            const written = step.mutations.find((mutation) => mutation.kind === 'set-ordering');
            store.stored = written!.snapshot as ALSessionConversation;
            return 'committed';
        }
    };
    return store;
}

function toTrackRead(conversation: ALSessionConversation): ALInboundOrderingTrackRead {
    const observations: ALInboundAdmissionObservations = {
        msgId: 'copy-3',
        senderId: 'sender',
        messageOwner: undefined,
        dedup: undefined,
        claim: undefined,
        ordering: { trackKey: TRACK_KEY, snapshot: conversation, buffered: [], evicted: false, orderingObserver: 'addressed', unreadable: false },
        buffered: undefined,
        deliveryProgress: { trackKey: TRACK_KEY, value: { completedThrough: 2, expireAtTimestamp: Date.now() + 60_000 } },
        supersedence: {},
        pendingAck: undefined,
        acks: [],
        nacks: [],
        controlOwners: undefined,
        storedMessage: undefined,
        liveIdMarker: undefined
    };
    return { observations, nowMs: Date.now(), orderingTrackTtlMs: 60_000 };
}

/** One look that tells what the stored record lets the lane tell now. */
async function tellDue(teller: ALSessionNoticeTeller, store: ReturnType<typeof createScriptedTrackStore>): Promise<void> {
    const track = toTrackRead(store.stored);
    const read = toALSessionConversationRead(TRACK_KEY, track);
    const telling = computeALSessionTelling({
        conversation: read.conversation!,
        completedThrough: 2,
        buffered: [],
        workerId: 'lane',
        nowMs: read.nowMs
    });
    expect(telling.kind).toBe('tell');
    await teller.tell({
        track,
        read,
        notices: telling.kind === 'tell' ? telling.notices : [],
        look: { atMs: read.nowMs, message: { senderId: 'sender', msgId: 'copy-3' }, tells: true, lostCommit: false, waits: false }
    });
}
