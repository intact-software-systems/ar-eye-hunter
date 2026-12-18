import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALRuntimeStoreRetentionConfig } from '@shared/alm/ALStoreRetention.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { NonRetryableException } from '@shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';

import {
    createInboundTestBackendStores,
    createInboundTestOrderedDelivery,
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
    readInboundTestAdmission,
    readInboundTestDecisionSurface,
    runInboundWorkDueNow,
    type InboundTestRuntime
} from '../inbound-runtime-test-fixture.ts';
import { toAskedRanges } from './session-ask-port.ts';
import { toToldSkipListener } from './told-skip-port.ts';

const ROOM = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room' };
// A release row's work key holds the track key, hashed past 35 characters, and the worker claims the rows one commit
// writes in work-key order: on `chat` 4's row comes before 5's, on `chat-a` and `chat-c` 5's comes first.
const RELEASE_ORDERING_KEYS = ['chat', 'chat-a', 'chat-b', 'chat-c'];
// Rounds of the worker, 40 ms apart, that outlast the retry delay of work handed back.
const HANDED_BACK_ROUNDS = 25;

describe('the WS server releases a held WS-leg copy whose carrier prior the track has passed', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    // The origin sent 9, 10 and 12 over WS; 11 never reached the server (it ended, or went over RTC). 12 replaces 10
    // under one supersedence key, so at 12's send 10 is no longer awaited and 12 names 9, as 10 did. 9 was lost and
    // its repair arrives last.
    it('delivers the newer copy after the older one of its key that shares its carrier prior', async () => {
        const delivered = await admitInOrder([copy(1, 0), copy(10, 9, 'K'), copy(12, 9, 'K'), copy(9, 1)]);

        expect(delivered).toEqual([1, 9, 10, 12]);
    });

    // The same release, where the origin's walk passed 10 because the server's receipt confirmed it.
    it('delivers the higher of two held copies that name one carrier prior, their sequences not adjacent', async () => {
        const delivered = await admitInOrder([copy(1, 0), copy(10, 9), copy(12, 9), copy(9, 1)]);

        expect(delivered).toEqual([1, 9, 10, 12]);
    });

    // The server confirmed 4, which waits on 3; 3 ended at the origin, so 5's walk passed both and names 2. The release
    // at 2 delivers 4 before 5.
    it('delivers a stored copy whose WS send ended before the copy released past it', async () => {
        const delivered = await admitInOrder([copy(1, 0), copy(4, 3), copy(5, 2), copy(2, 1)]);

        expect(delivered).toEqual([1, 2, 4, 5]);
    });

    // 1 and 2 are delivered when 5 arrives: the arrival releases the stored 4 first.
    it('delivers a stored copy an arriving copy passes before that copy', async () => {
        const delivered = await admitInOrder([copy(1, 0), copy(2, 1), copy(4, 3), copy(5, 2)]);

        expect(delivered).toEqual([1, 2, 4, 5]);
    });

    // 5 waits on 4, which ended; 6 names 3. 7 replaces 3 under one key, deleting its slot, so 6 waits on 2. 2's release
    // passes 3, which no delivery will complete, and releases 5 at 2, then 6 and 7; 8 follows. In the receipted form 7
    // names 2: the origin's walk passed 3, which 7 replaces, the ended 4, and 5 and 6, which the server confirmed.
    it.each([
        { replacing: 'names the copy before it', carrierPriorSeq: 6 },
        { replacing: 'names the sequence below the deleted one', carrierPriorSeq: 2 }
    ])('delivers a stored copy released past a deleted slot, where the copy that replaced it $replacing', async ({ carrierPriorSeq }) => {
        const delivered = await admitInOrder([
            copy(1, 0),
            copy(3, 2, 'K'),
            copy(5, 4),
            copy(6, 3),
            copy(7, carrierPriorSeq, 'K'),
            copy(2, 1),
            copy(8, 7)
        ]);

        expect(delivered).toEqual([1, 2, 5, 6, 7, 8]);
    });

    // As above one sequence on, at an arrival: 3 arrives at 2 and its release passes the deleted 4, then 6 and 7.
    it('delivers a stored copy an arrival releases past a sequence whose slot a newer copy deleted', async () => {
        const delivered = await admitInOrder([
            copy(1, 0),
            copy(2, 1),
            copy(4, 3, 'K'),
            copy(6, 5),
            copy(7, 4),
            copy(8, 7, 'K'),
            copy(3, 2),
            copy(9, 8)
        ]);

        expect(delivered).toEqual([1, 2, 3, 6, 7, 8, 9]);
    });

    // 3 carries no origin record and waits on 2; 4 names 1, so the origin awaited no WS send between 1 and 4 when it
    // sent it. The arrival of 4 releases the stored 3 first: a stored copy that offers no position still counts as
    // stored at the WS server.
    it('delivers a stored copy that carries no origin record before the arriving copy that passes it', async () => {
        const delivered = await admitInOrder([copy(1, 0), withoutOriginRecord(copy(3, 2)), copy(4, 1)]);

        expect(delivered).toEqual([1, 3, 4]);
    });

    // 3 waits on 2 and expires before 2 arrives; 4 names 3. 2's release passes 3, which has no stored slot, and releases
    // 4, which the WS server delivers past 3, as the track passed it; on main 4 and 5 end resync-required.
    it('delivers a stored copy released past a slot that expired, and keeps the track', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_800_000_000_000);
        const fixture = createEveryTrackRuntime('carrier-prior-below-position-expired-slot');
        for (const msg of [copy(1, 0), copy(3, 2, undefined, 2_000), copy(4, 3)]) {
            await admitAndRun(fixture, msg);
        }
        vi.setSystemTime(1_800_000_003_000);
        for (const msg of [copy(2, 1), copy(5, 4)]) {
            await admitAndRun(fixture, msg);
        }
        fixture.runtime.dispose();

        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1, 2, 4, 5]);
    });

    // The track rests on a sequence with no stored slot, which no delivery completes: 2's release steps over it last,
    // where the copy that waited on it expired first, or it is the copy that expired. The WS server steps over such a
    // sequence once its position passed it (D1106, fourth ruling): each copy after it is delivered, in order, after the
    // stored copies released before it. On the deleted form 8 names 3 and releases the stored 5 and 7 first; 5 waits on
    // 4, never sent, and 7 on 6, which expired.
    it.each([
        {
            form: 'a slot a newer copy of its key deleted',
            held: () => [copy(1, 0), copy(3, 2, 'K'), copy(6, 3, undefined, 2_000), copy(7, 6, 'K'), copy(5, 4)],
            later: () => [copy(2, 1), copy(8, 3), copy(9, 8)],
            delivered: [1, 2, 5, 7, 8, 9]
        },
        {
            form: 'a held copy that expired, which the next copy names',
            held: () => [copy(1, 0), copy(3, 2), copy(4, 3, undefined, 2_000)],
            later: () => [copy(2, 1), copy(5, 4), copy(6, 5)],
            delivered: [1, 2, 3, 5, 6]
        },
        {
            form: 'a held copy that expired, which the origin\'s walk passed',
            held: () => [copy(1, 0), copy(3, 2), copy(4, 3, undefined, 2_000)],
            later: () => [copy(2, 1), copy(5, 3), copy(6, 5)],
            delivered: [1, 2, 3, 5, 6]
        }
    ])('continues past a position resting on $form', async ({ held, later, delivered }) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_800_000_000_000);
        const resyncs: ALInboundResyncRequired[] = [];
        const fixture = createEveryTrackRuntime('carrier-prior-below-position-no-slot-position', undefined, (resync) => {
            resyncs.push(resync);
        });
        for (const msg of held()) {
            await admitAndRun(fixture, msg);
        }
        vi.setSystemTime(1_800_000_003_000);
        for (const msg of later()) {
            await admitAndRun(fixture, msg);
        }
        fixture.runtime.dispose();

        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual(delivered);
        expect(resyncs).toEqual([]);
    });

    // 2's dispatch fails for good, so 3, which waits on it, ends resync-required while 2's slot is stored. Once both
    // slots expire, 3 is a sequence the track passed with no stored slot, so 4 and 5 are delivered past it.
    it('delivers past a copy that ended resync-required once its slot expired', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_800_000_000_000);
        const resyncs: ALInboundResyncRequired[] = [];
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'every-track',
            canDispatchMessage: () => true,
            stores: createInboundTestStores({
                namespace: 'carrier-prior-below-position-resync-expired',
                storage: 'memory',
                observer: createPassThroughIndexedDbOperationObserver()
            }),
            random: () => 0,
            effectWorkerId: 'carrier-prior-below-position-resync-expired',
            gateDispatch: async (msg) => {
                if (msg.ordering?.seq === 2) {
                    throw new NonRetryableException('The consumer refused this message');
                }
            },
            onResyncRequired: (resync) => resyncs.push(resync)
        });
        for (const msg of [copy(1, 0), copy(2, 1, undefined, 2_000), copy(3, 2, undefined, 2_000)]) {
            await admitAndRun(fixture, msg);
        }
        const endedBeforeExpiry = resyncs.map((resync) => resync.msg.ordering?.seq);
        vi.setSystemTime(1_800_000_003_000);
        for (const msg of [copy(4, 3), copy(5, 4)]) {
            await admitAndRun(fixture, msg);
        }
        fixture.runtime.dispose();

        expect(endedBeforeExpiry).toEqual([3]);
        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1, 4, 5]);
        expect(resyncs.map((resync) => resync.msg.ordering?.seq)).toEqual([3]);
    });

    // 4 and 5 both wait on 3, which ended at the origin; 6 names 2. 2's admission releases 4, 5 and 6 at once. 5's slot
    // waits on 3, which no delivery completes, so a completion of 5 is placed only where 5's readiness found it ready,
    // and that readiness waits on the stored 4 below it: whatever completes first, 5 does not pass 4.
    it('refuses to complete a copy while a stored copy below it is owed, whatever completes first', async () => {
        const fixture = createEveryTrackRuntime('carrier-prior-below-position-completion-guard');
        for (const msg of [copy(1, 0), copy(4, 3), copy(5, 3), copy(6, 2)]) {
            await admitAndRun(fixture, msg);
        }
        await fixture.runtime.admitIncomingMessage(copy(2, 1), INBOUND_TEST_SOURCE);
        fixture.runtime.dispose();
        const delivery = createInboundTestOrderedDelivery(fixture.stores.admissionStore, { orderingObserver: 'every-track' });
        await delivery.complete(copy(2, 1), 'delivered', 1);

        expect(await delivery.readiness(copy(5, 3))).toEqual({ kind: 'waiting' });
        // A completion of 5 after a readiness read made before 2 completed.
        expect(await delivery.complete(copy(5, 3), 'delivered', 1)).toBe('retry');
        expect(await delivery.readiness(copy(4, 3))).toEqual({ kind: 'ready', readyThrough: 2 });
        expect(await delivery.complete(copy(4, 3), 'delivered', 2)).toMatchObject({ position: { completedThrough: 4 } });
        expect(await delivery.readiness(copy(5, 3))).toEqual({ kind: 'ready', readyThrough: 4 });
        expect(await delivery.complete(copy(5, 3), 'delivered', 4)).toMatchObject({ position: { completedThrough: 5 } });
    });

    // 4 and 5 both wait on 3, which ended at the origin; 6 names 2, so the origin awaited none of 3, 4 or 5 when it sent
    // 6. The release at 2, or 6's arrival at 2, releases 4, 5 and 6 in one commit, each by its own work row. Where the
    // ordering key puts 5's row before 4's (`RELEASE_ORDERING_KEYS`), 5's delivery is read before 4's completes, while
    // 5's slot still waits on 3, which has no stored slot and which the track's position has passed.
    describe.each(RELEASE_ORDERING_KEYS)('on the ordering key %s', (orderingKey) => {
        it.each([
            { path: 'a release', copies: () => [copy(1, 0), copy(4, 3), copy(5, 3), copy(6, 2), copy(2, 1), copy(7, 6)] },
            { path: 'an arrival', copies: () => [copy(1, 0), copy(2, 1), copy(4, 3), copy(5, 3), copy(6, 2), copy(7, 6)] }
        ])('delivers each stored copy $path passes, though two wait on a sequence with no stored slot', async ({ copies }) => {
            const delivered = await admitInOrder(copies().map((msg) => onOrderingKey(orderingKey, msg)));

            expect(delivered).toEqual([1, 2, 4, 5, 6, 7]);
        });
    });

    // 4 waits on 3, which ended at the origin, and lives 3 s; 6 waits on 5, which ended too; 7 names 2. 2 arrives at
    // 2.990 s and its commit releases 4, 6 and 7, each slot still waiting on the sequence its admission recorded. 4
    // expires at 3 s, before its row runs: 4 is never delivered, and 6, owed after it, must not wait on it for good.
    it('delivers the copies released after a stored copy that expires between its release and its dispatch', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_800_000_000_000);
        const resyncs: ALInboundResyncRequired[] = [];
        const fixture = createEveryTrackRuntime('carrier-prior-below-position-expired-released', undefined, (resync) => {
            resyncs.push(resync);
        });
        for (const msg of [copy(1, 0), copy(4, 3, undefined, 3_000), copy(6, 5), copy(7, 2)]) {
            await admitAndRun(fixture, msg);
        }
        vi.setSystemTime(1_800_000_002_990);
        await fixture.runtime.admitIncomingMessage(copy(2, 1), INBOUND_TEST_SOURCE);
        vi.setSystemTime(1_800_000_003_001);
        await runInboundWorkDueNow(fixture);
        await admitAndRun(fixture, copy(8, 7));
        fixture.runtime.dispose();

        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1, 2, 6, 7, 8]);
        expect(resyncs).toEqual([]);
    });

    it('refuses an arrival whose track took a copy after its read, and releases that copy on the retry', async () => {
        const fixture = createEveryTrackRuntime('carrier-prior-below-position-arrival-guard');
        for (const msg of [copy(1, 0), copy(2, 1), copy(4, 3)]) {
            await admitAndRun(fixture, msg);
        }
        const fenced = await readInboundTestAdmission(fixture.stores.admissionStore, copy(5, 2), 'every-track');
        await admitAndRun(fixture, copy(6, 5));

        expect(await fixture.stores.admissionStore.commitBundle(fenced)).toBe('conflict');
        await admitAndRun(fixture, copy(5, 2));
        fixture.runtime.dispose();
        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1, 2, 4, 5, 6]);
    });

    // The commit that releases 4 is guarded by the track it read: a copy committed on the track
    // between that read and the commit conflicts it, and the retry releases the new copy too.
    it('refuses a release whose track took a copy after its read, and releases that copy on the retry', async () => {
        const fixture = createEveryTrackRuntime('carrier-prior-below-position-guard');
        for (const msg of [copy(1, 0), copy(4, 3), copy(5, 2)]) {
            await admitAndRun(fixture, msg);
        }
        const fenced = await readInboundTestAdmission(fixture.stores.admissionStore, copy(2, 1), 'every-track');
        await admitAndRun(fixture, copy(6, 5));

        expect(await fixture.stores.admissionStore.commitBundle(fenced)).toBe('conflict');
        await admitAndRun(fixture, copy(2, 1));
        fixture.runtime.dispose();
        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1, 2, 4, 5, 6]);
    });

    // 4 names no deadline: its owner row keeps the work retention from 4's admission, and the release's work row the same
    // retention from 5's admission or 2's, later.
    // Each case builds its copies once the clock is set, so their deadlines run from it.
    it.each([
        {
            path: 'a release',
            copies: () => [copy(1, 0), copy(4, 3, undefined, null), copy(5, 2)],
            releasing: () => copy(2, 1)
        },
        {
            path: 'an arrival',
            copies: () => [copy(1, 0), copy(2, 1), copy(4, 3, undefined, null)],
            releasing: () => copy(5, 2)
        }
    ])('keeps the stored copy $path releases within the retention of that copy\'s owner row', async ({ copies, releasing }) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_800_000_000_000);
        const fixture = createEveryTrackRuntime('carrier-prior-below-position-retention', {
            msgOwnerTtlMs: 60_000,
            durableEffectTtlMs: 6 * 3_600_000
        });
        for (const msg of copies()) {
            await admitAndRun(fixture, msg);
        }
        vi.setSystemTime(1_800_000_010_000);
        const released = releasing();
        const { admissionStore } = fixture.stores;
        const stored = (await readInboundTestDecisionSurface(admissionStore, released)).bufferedSnapshots
            .find((slot) => slot.seq === 4);
        const bundle = await readInboundTestAdmission(admissionStore, released, 'every-track');
        fixture.runtime.dispose();

        const releasedSlot = bundle.mutations.find((mutation) => mutation.kind === 'set-buffered' && mutation.snapshot.seq === 4);
        expect(releasedSlot?.kind === 'set-buffered' ? releasedSlot.expireAtTimestamp : undefined)
            .toBeLessThanOrEqual(stored!.ownerRetainUntilMs);
    });
});

describe('the WS server releasing stored copies past sequences with no stored slot', () => {
    // Each copy 4, 6, 8, ... waits on the odd sequence below it, which ended at the origin; the last copy names 2. 2's
    // arrival releases them all, each past a sequence with no stored slot: each completion hands on the next copy
    // directly, and the WS server reads the few sequences above its progress one by one rather than list the track,
    // so a released copy costs about the same reads whatever the number of copies stored with it, and lists nothing.
    it('reads about the same per released copy for eight copies as for thirty-two, and lists the track twice in all', async () => {
        const [few, many] = [await readReleaseCost(8), await readReleaseCost(32)];

        expect(many.delivered).toBe(32 + 3);
        expect(many.lists).toBeLessThanOrEqual(few.lists);
        expect(many.lists).toBeLessThanOrEqual(2);
        expect(many.readsPerCopy).toBeLessThanOrEqual(few.readsPerCopy + 5);
    });
});

describe('the WS server behind a WS send that never reaches it', () => {
    // An unreceipted origin still awaits 2, which never arrives, so each later send names the one before it and is held
    // behind 2 for as long as its lifetime lasts (a stated limit, as on `main`).
    it('holds each later unreceipted copy behind it while their lifetimes last', async () => {
        expect(await admitInOrder([copy(1, 0), ...Array.from({ length: 8 }, (_, index) => copy(index + 3, index + 2))]))
            .toEqual([1]);
    });
});

describe('a browser session past a held copy that expired', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    // 3, held for 2, expires, and 4, held for 3, names it. 2's arrival passes 3, which has no stored slot: the app is told
    // 3 expired in its place, and 4 and 5 follow.
    it('tells the held copy that expired in its place once its gap closes, and delivers the copies that name it', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_800_000_000_000);
        const resyncs: ALInboundResyncRequired[] = [];
        const heard: string[] = [];
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'addressed',
            canDispatchMessage: () => true,
            stores: createInboundTestStores({
                namespace: 'carrier-prior-below-position-session-expired',
                storage: 'memory',
                observer: createPassThroughIndexedDbOperationObserver()
            }),
            random: () => 0,
            effectWorkerId: 'carrier-prior-below-position-session-expired',
            onResyncRequired: (resync) => resyncs.push(resync),
            gateDispatch: async (msg) => {
                heard.push(`${msg.ordering?.seq}`);
            },
            ...toToldSkipListener((skip) => heard.push(`${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`))
        });
        for (const msg of [sessionCopy(1, 0), sessionCopy(3, 2, 2_000), sessionCopy(4, 3)]) {
            await admitAndRun(fixture, msg);
        }
        vi.setSystemTime(1_800_000_003_000);
        for (const msg of [sessionCopy(2, 1), sessionCopy(5, 4)]) {
            await admitAndRun(fixture, msg);
        }
        fixture.runtime.dispose();

        expect(heard).toEqual(['1', '2', 'held-message-expired 3-3', '4', '5']);
        expect(resyncs).toEqual([]);
    });

    // 4, held for 2, expires; its record says 3 went to others, and 5 waits on it. 2 arrives, and the position passes 3
    // and 4: the app is told 4 expired, and 5 and 6 are delivered, with nothing missing below them to ask for.
    it('tells an expired held copy past sequences sent to others, and delivers the live copies behind it', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_800_000_000_000);
        const resyncs: ALInboundResyncRequired[] = [];
        const heard: string[] = [];
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'addressed',
            canDispatchMessage: () => true,
            stores: createInboundTestStores({
                namespace: 'carrier-prior-below-position-session-expired-past-others',
                storage: 'memory',
                observer: createPassThroughIndexedDbOperationObserver()
            }),
            random: () => 0,
            effectWorkerId: 'carrier-prior-below-position-session-expired-past-others',
            onResyncRequired: (resync) => resyncs.push(resync),
            gateDispatch: async (msg) => {
                heard.push(`${msg.ordering?.seq}`);
            },
            ...toToldSkipListener((skip) => heard.push(`${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`))
        });
        for (const msg of [sessionCopy(1, 0), sessionCopy(4, 2, 2_000), sessionCopy(5, 4)]) {
            await admitAndRun(fixture, msg);
        }
        vi.setSystemTime(1_800_000_003_000);
        const sentBefore = fixture.controlSends.length;
        for (const msg of [sessionCopy(2, 1), sessionCopy(6, 5)]) {
            await admitAndRun(fixture, msg);
        }
        for (let atMs = 3_250; atMs <= 70_000; atMs += 250) {
            vi.setSystemTime(1_800_000_000_000 + atMs);
            await runInboundWorkDueNow(fixture);
        }
        fixture.runtime.dispose();

        expect(heard).toEqual(['1', '2', 'held-message-expired 4-4', '5', '6']);
        expect(toAskedRanges(fixture.controlSends.slice(sentBefore).flat())).toEqual([]);
        expect(resyncs).toEqual([]);
    });
});

describe('a copy handed to the application', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    // 5 names 2, so it is next in order, and 6 follows it. While the application holds 5, three other tracks fill a store
    // that keeps two and evict 5's track; a late 3 naming 2 then opens a new one. 5's readiness decided at the progress 2, which still
    // stands, so its completion places it there: the application is not handed 5 again, nor 3 after it.
    describe.each(['addressed', 'every-track'] as const)('observing %s tracks', (observer) => {
        it.each(['memory', 'indexeddb'] as const)(
            'completes it where its readiness decided, though its track left during the dispatch, on %s',
            async (storage) => {
                const toCopy = (seq: number, priorSeq: number) => observer === 'addressed' ? sessionCopy(seq, priorSeq) : copy(seq, priorSeq);
                let evicting = true;
                const name = `carrier-prior-below-position-evicted-${observer}-${storage}`;
                const stores = createInboundTestStores({
                    namespace: name,
                    storage,
                    observer: createPassThroughIndexedDbOperationObserver(),
                    maxOrderingTracks: 2
                });
                // A second runtime on the same stores admits while the first one's application holds 5.
                const arrivals = createInboundTestRuntime({
                    carrier: 'ws',
                    orderingObserver: observer,
                    canDispatchMessage: () => true,
                    stores,
                    random: () => 0,
                    effectWorkerId: `${name}-arrivals`
                });
                const fixture = createInboundTestRuntime({
                    carrier: 'ws',
                    orderingObserver: observer,
                    canDispatchMessage: () => true,
                    stores,
                    random: () => 0,
                    effectWorkerId: name,
                    gateDispatch: async (msg) => {
                        if (msg.ordering?.orderingKey !== 'chat' || msg.ordering.seq !== 5 || !evicting) {
                            return;
                        }
                        evicting = false;
                        for (const orderingKey of ['other-1', 'other-2', 'other-3']) {
                            await waitForTheClock();
                            const other = onOrderingKey(orderingKey, withMsgId(orderingKey, toCopy(1, 0)));
                            await arrivals.runtime.admitIncomingMessage(other, INBOUND_TEST_SOURCE);
                        }
                        await arrivals.runtime.admitIncomingMessage(toCopy(3, 2), INBOUND_TEST_SOURCE);
                    }
                });
                for (const msg of [toCopy(1, 0), toCopy(2, 1)]) {
                    await waitForTheClock();
                    await admitAndRun(fixture, msg);
                }
                for (const msg of [toCopy(5, 2), toCopy(6, 5)]) {
                    await waitForTheClock();
                    await fixture.runtime.admitIncomingMessage(msg, INBOUND_TEST_SOURCE);
                }
                for (let round = 0; round < HANDED_BACK_ROUNDS; round += 1) {
                    await runInboundWorkDueNow(fixture);
                    await new Promise((resolve) => setTimeout(resolve, 40));
                }
                fixture.runtime.dispose();

                expect(fixture.deliveredMessages.filter((msg) => msg.ordering?.orderingKey === 'chat').map((msg) => msg.ordering?.seq))
                    .toEqual([1, 2, 5, 6]);
            }
        );
    });

    // 5 waits on 4, which ended at the origin; 6 names 2. 2's arrival releases 5 past 3 and 4, which have no stored slot.
    // While the application holds 5, the track's position row leaves; 5's completion places it at the progress its
    // readiness decided at, and 6 follows.
    it('completes a copy released past a sequence with no stored slot, though the track\'s position left during the dispatch', async () => {
        const resyncs: ALInboundResyncRequired[] = [];
        let removing = true;
        const { backend, stores } = createInboundTestBackendStores({
            namespace: 'carrier-prior-below-position-position-left',
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'every-track',
            canDispatchMessage: () => true,
            stores,
            random: () => 0,
            effectWorkerId: 'carrier-prior-below-position-position-left',
            onResyncRequired: (resync) => resyncs.push(resync),
            gateDispatch: async (msg) => {
                if (msg.ordering?.seq === 5 && removing) {
                    removing = false;
                    await backend.write(async (session) => {
                        await session.remove(`${stores.admissionStore.namespace}:ordering:${toALOrderingTrackKey(msg)}`);
                    });
                }
            }
        });
        for (const msg of [copy(1, 0), copy(5, 4), copy(6, 2), copy(2, 1)]) {
            await admitAndRun(fixture, msg);
        }
        fixture.runtime.dispose();

        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1, 2, 5, 6]);
        expect(resyncs).toEqual([]);
    });
});

describe('a copy whose lifetime ends while it is next in order', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    // 2 arrives in order, but its consumer is unavailable until 2's lifetime of 2 s ends; then 3 and 4 arrive. The WS
    // server steps over 2, which has no stored slot and which its track passed; nobody is told that 2 was lost. A session
    // tells its app 2 expired, in its place, and delivers 3 and 4.
    it.each([
        { observer: 'every-track' as const, delivered: [1, 3, 4], told: [], resynced: [] },
        { observer: 'addressed' as const, delivered: [1, 3, 4], told: ['held-message-expired 2-2'], resynced: [] }
    ])('observing $observer tracks, delivers $delivered after it expires undelivered', async ({ observer, delivered, told, resynced }) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_800_000_000_000);
        const toCopy = (seq: number, priorSeq: number, ttlMs?: number) =>
            observer === 'addressed' ? sessionCopy(seq, priorSeq, ttlMs) : copy(seq, priorSeq, undefined, ttlMs);
        const resyncs: ALInboundResyncRequired[] = [];
        const heard: string[] = [];
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: observer,
            canDispatchMessage: (msg) => msg.ordering?.seq !== 2,
            stores: createInboundTestStores({
                namespace: `carrier-prior-below-position-undelivered-${observer}`,
                storage: 'memory',
                observer: createPassThroughIndexedDbOperationObserver()
            }),
            random: () => 0,
            effectWorkerId: `carrier-prior-below-position-undelivered-${observer}`,
            onResyncRequired: (resync) => resyncs.push(resync)
        });
        for (const msg of [toCopy(1, 0), toCopy(2, 1, 2_000)]) {
            await admitAndRun(fixture, msg);
        }
        vi.setSystemTime(1_800_000_003_000);
        for (const msg of [toCopy(3, 2), toCopy(4, 3)]) {
            await admitAndRun(fixture, msg);
        }
        fixture.runtime.dispose();

        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual(delivered);
        expect(resyncs.map((resync) => resync.msg.ordering?.seq)).toEqual(resynced);
    });

    // 2 ends while its consumer is unavailable, and 3 names it; 4 replaces 3 under one supersedence key before 3 is
    // handed over, so 3 completes undelivered past 2, which its track passed with no stored slot. Its completion follows
    // the progress its readiness decided at, as a delivered copy's does, and the track goes on.
    describe.each(['throws', 'is unavailable'] as const)('while the consumer %s', (consumer) => {
        it.each(['chat', 'chat-a', 'chat-c', 'k', 'an-ordering-key-of-more-than-thirty-five-characters'])(
            'completes a replaced copy past it and delivers the rest of %s',
            async (orderingKey) => {
                vi.useFakeTimers({ toFake: ['Date'] });
                vi.setSystemTime(1_800_000_000_000);
                let down = false;
                const resyncs: ALInboundResyncRequired[] = [];
                const fixture = createInboundTestRuntime({
                    carrier: 'ws',
                    orderingObserver: 'every-track',
                    canDispatchMessage: () => consumer === 'throws' || !down,
                    stores: createInboundTestStores({
                        namespace: `carrier-prior-below-position-replaced-${consumer}-${orderingKey}`,
                        storage: 'memory',
                        observer: createPassThroughIndexedDbOperationObserver()
                    }),
                    random: () => 0,
                    effectWorkerId: `carrier-prior-below-position-replaced-${consumer}-${orderingKey}`,
                    onResyncRequired: (resync) => resyncs.push(resync),
                    gateDispatch: async () => {
                        if (down) {
                            throw new Error('the consumer is down');
                        }
                    }
                });
                const onKey = (msg: ALMessage) => onOrderingKey(orderingKey, msg);
                await admitAndRun(fixture, onKey(copy(1, 0)));
                down = true;
                await admitAndRun(fixture, onKey(copy(2, 1, undefined, 1_000)));
                vi.setSystemTime(1_800_000_002_000);
                await admitAndRun(fixture, onKey(copy(3, 2, 'S')));
                await admitAndRun(fixture, onKey(copy(4, 3, 'S')));
                down = false;
                for (let round = 0; round < 4; round += 1) {
                    vi.setSystemTime(Date.now() + 5_000);
                    await runInboundWorkDueNow(fixture);
                }
                for (const msg of [copy(5, 4), copy(6, 5)]) {
                    await admitAndRun(fixture, onKey(msg));
                }
                fixture.runtime.dispose();

                expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1, 4, 5, 6]);
                expect(resyncs).toEqual([]);
            }
        );
    });

    // 4 names 3, which ended at the origin, and 6 names 2. 2's arrival releases 4 past 3 while the consumer is unavailable,
    // and 7 replaces 4 under one supersedence key before 4 is handed over: 4's release completes it undelivered past 3,
    // at the progress its readiness decided, and 6 and 7 follow.
    it.each(['chat', 'chat-a', 'chat-c', 'k'])('completes a released copy its key replaced past an ended sequence on %s', async (orderingKey) => {
        let available = true;
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'every-track',
            canDispatchMessage: () => available,
            stores: createInboundTestStores({
                namespace: `carrier-prior-below-position-released-replaced-${orderingKey}`,
                storage: 'memory',
                observer: createPassThroughIndexedDbOperationObserver()
            }),
            random: () => 0,
            effectWorkerId: `carrier-prior-below-position-released-replaced-${orderingKey}`
        });
        for (const msg of [copy(1, 0), copy(4, 3, 'S'), copy(6, 2)]) {
            await admitAndRun(fixture, onOrderingKey(orderingKey, msg));
        }
        available = false;
        for (const msg of [copy(2, 1), copy(7, 6, 'S')]) {
            await admitAndRun(fixture, onOrderingKey(orderingKey, msg));
        }
        available = true;
        for (let round = 0; round < HANDED_BACK_ROUNDS; round += 1) {
            await runInboundWorkDueNow(fixture);
            await new Promise((resolve) => setTimeout(resolve, 40));
        }
        fixture.runtime.dispose();

        expect(fixture.deliveredMessages.map((msg) => msg.ordering?.seq)).toEqual([1, 2, 6, 7]);
    });

    // Two workers on one store. A hands 2 to the application, which holds it past 2's lifetime of 2 s; then B admits 3,
    // which names 2. On the WS server nothing stored says that 2 is still with the application: its slot and its work
    // row left with its lifetime, so it hands 3 over before the application returns 2 (a stated limit). A session's claim
    // keeps 2 until the claim's lease ends: B tells nothing and hands nothing, and A hands 3 once 2 returns.
    it.each([
        { observer: 'every-track' as const, events: ['A hands 2', 'B hands 3', 'B returns 3', 'A returns 2'] },
        {
            observer: 'addressed' as const,
            events: ['A hands 2', 'A returns 2', 'A hands 3', 'A returns 3']
        }
    ])('observing $observer tracks, while the application still holds it: $events', async ({ observer, events }) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_800_000_000_000);
        const toCopy = (seq: number, priorSeq: number, ttlMs?: number) =>
            observer === 'addressed' ? sessionCopy(seq, priorSeq, ttlMs) : copy(seq, priorSeq, undefined, ttlMs);
        const stores = createInboundTestStores({
            namespace: `carrier-prior-below-position-held-${observer}`,
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const log: string[] = [];
        let returnTwo = () => {};
        const twoReturned = new Promise<void>((resolve) => {
            returnTwo = resolve;
        });
        const worker = (name: string) =>
            createInboundTestRuntime({
                carrier: 'ws',
                orderingObserver: observer,
                canDispatchMessage: () => true,
                stores,
                random: () => 0,
                effectWorkerId: `carrier-prior-below-position-held-${observer}-${name}`,
                onResyncRequired: (resync) => log.push(`${name} resync ${resync.msg.ordering?.seq}`),
                ...toToldSkipListener((skip) => log.push(`${name} told ${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`)),
                gateDispatch: async (msg) => {
                    log.push(`${name} hands ${msg.ordering?.seq}`);
                    if (msg.ordering?.seq === 2) {
                        await twoReturned;
                    }
                    log.push(`${name} returns ${msg.ordering?.seq}`);
                }
            });
        const a = worker('A');
        await admitAndRun(a, toCopy(1, 0));
        await a.runtime.admitIncomingMessage(toCopy(2, 1, 2_000), INBOUND_TEST_SOURCE);
        const handingTwo = runInboundWorkDueNow(a);
        await vi.waitFor(() => expect(log).toContain('A hands 2'));
        // A's page runs its timers while its application holds 2, as a live page does.
        vi.setSystemTime(1_800_000_001_000);
        await a.timers.advanceTo(Date.now());
        vi.setSystemTime(1_800_000_002_001);
        const b = worker('B');
        await admitAndRun(b, toCopy(3, 2));
        returnTwo();
        await handingTwo;
        await runInboundWorkDueNow(b);
        a.runtime.dispose();
        b.runtime.dispose();

        expect(log.filter((event) => !event.endsWith(' 1'))).toEqual(events);
    });

    // The WS server hands a copy to the application in as many turns after its last store read as it did before a
    // session's claim could keep a copy: the lease a session's claim writes is decided without a turn, and the WS server
    // writes none. A turn added here moves the WS server's concurrent deliveries against each other, so before changing
    // the count, compare those deliveries before and after the change.
    it.each([
        { lifetime: 'that its claim outlasts', ttlMs: 2_000 },
        { lifetime: 'that outlasts its claim', ttlMs: 60_000 }
    ])('the WS server hands a copy $lifetime to the application five turns after its last store read', async ({ ttlMs }) => {
        const turns = createTurnCounter();
        const { backend, stores } = createInboundTestBackendStores({
            namespace: `carrier-prior-below-position-turns-${ttlMs}`,
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const [readWithin, write] = [backend.readWithin.bind(backend), backend.write.bind(backend)];
        vi.spyOn(backend, 'readWithin').mockImplementation((read) => restartsTurns(readWithin(read), turns));
        vi.spyOn(backend, 'write').mockImplementation((mutate, ...rest) => restartsTurns(write(mutate, ...rest), turns));
        const handed: number[] = [];
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'every-track',
            canDispatchMessage: () => true,
            stores,
            random: () => 0,
            effectWorkerId: `carrier-prior-below-position-turns-${ttlMs}`,
            gateDispatch: async () => {
                handed.push(turns.stop());
            }
        });
        await admitAndRun(fixture, copy(1, 0, undefined, ttlMs));
        fixture.runtime.dispose();

        expect(handed).toEqual([5]);
    });

    // The same holds after the application returns: the WS server's next store call follows the return in as many
    // turns as before a session's claim could keep a copy, since the lease run it awaits is none.
    it.each([
        { lifetime: 'that its claim outlasts', ttlMs: 2_000 },
        { lifetime: 'that outlasts its claim', ttlMs: 60_000 }
    ])('the WS server reaches the store again two turns after the application returns a copy $lifetime', async ({ ttlMs }) => {
        const turns = createTurnCounter();
        const { backend, stores } = createInboundTestBackendStores({
            namespace: `carrier-prior-below-position-return-turns-${ttlMs}`,
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver()
        });
        const returned: number[] = [];
        const state = { returning: false };
        const stopOnReturn = (): void => {
            if (state.returning) {
                state.returning = false;
                returned.push(turns.stop());
            }
        };
        const [readWithin, write] = [backend.readWithin.bind(backend), backend.write.bind(backend)];
        vi.spyOn(backend, 'readWithin').mockImplementation((read) => {
            stopOnReturn();
            return readWithin(read);
        });
        vi.spyOn(backend, 'write').mockImplementation((mutate, ...rest) => {
            stopOnReturn();
            return write(mutate, ...rest);
        });
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'every-track',
            canDispatchMessage: () => true,
            stores,
            random: () => 0,
            effectWorkerId: `carrier-prior-below-position-return-turns-${ttlMs}`,
            gateDispatch: async () => {
                state.returning = true;
                turns.start();
            }
        });
        await admitAndRun(fixture, copy(1, 0, undefined, ttlMs));
        fixture.runtime.dispose();

        expect(returned).toEqual([2]);
    });
});

/** Counts the microtask turns since it was last started, up to a thousand, until it is stopped. */
function createTurnCounter(): { start: () => void; stop: () => number; } {
    const state = { turns: 0, counting: false };
    const step = (): void => {
        if (!state.counting || state.turns >= 1_000) {
            state.counting = false;
            return;
        }
        state.turns += 1;
        queueMicrotask(step);
    };
    return {
        start: () => {
            state.turns = 0;
            if (!state.counting) {
                state.counting = true;
                queueMicrotask(step);
            }
        },
        stop: () => {
            state.counting = false;
            return state.turns;
        }
    };
}

/** `pending`, starting `turns` again once it settles. */
function restartsTurns<T>(pending: Promise<T>, turns: { start: () => void; }): Promise<T> {
    void pending.then(() => turns.start(), () => turns.start());
    return pending;
}

/** The backend reads per copy, and lists in all, that releasing `count` stored copies past ended sequences takes. */
async function readReleaseCost(count: number): Promise<{ delivered: number; readsPerCopy: number; lists: number; }> {
    const namespace = `carrier-prior-below-position-release-cost-${count}`;
    const { backend, stores } = createInboundTestBackendStores({
        namespace,
        storage: 'memory',
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const calls = { read: 0, list: 0, counting: false };
    const countSession = <T extends object>(session: T): T =>
        new Proxy(session, {
            get(target, property, receiver) {
                if (calls.counting && (property === 'read' || property === 'list')) {
                    calls[property] += 1;
                }
                return Reflect.get(target, property, receiver);
            }
        });
    const [readWithin, write] = [backend.readWithin.bind(backend), backend.write.bind(backend)];
    vi.spyOn(backend, 'readWithin').mockImplementation((read) => readWithin((session) => read(countSession(session))));
    vi.spyOn(backend, 'write').mockImplementation((mutate, ...rest) => write((session) => mutate(countSession(session)), ...rest));
    const fixture = createInboundTestRuntime({
        carrier: 'ws',
        orderingObserver: 'every-track',
        canDispatchMessage: () => true,
        stores,
        random: () => 0,
        effectWorkerId: namespace
    });
    await admitAndRun(fixture, copy(1, 0));
    for (let index = 0; index < count; index += 1) {
        await fixture.runtime.admitIncomingMessage(copy(4 + index * 2, 3 + index * 2), INBOUND_TEST_SOURCE);
    }
    await fixture.runtime.admitIncomingMessage(copy(4 + count * 2, 2), INBOUND_TEST_SOURCE);
    calls.counting = true;
    await admitAndRun(fixture, copy(2, 1));
    fixture.runtime.dispose();
    return { delivered: fixture.deliveredMessages.length, readsPerCopy: calls.read / count, lists: calls.list };
}

/** A turn of the clock, so each track the store keeps is used at its own time. */
async function waitForTheClock(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 3));
}

/** The same copy under another message id. */
function withMsgId(msgId: string, msg: ALMessage): ALMessage {
    return { ...msg, id: { ...msg.id, msgId } };
}

async function admitInOrder(copies: readonly ALMessage[]): Promise<readonly (number | undefined)[]> {
    const fixture = createEveryTrackRuntime(
        `carrier-prior-below-position-${copies.map((msg) => msg.ordering?.seq).join('-')}-${copies.length}`
    );
    for (const msg of copies) {
        await admitAndRun(fixture, msg);
    }
    fixture.runtime.dispose();
    return fixture.deliveredMessages.map((msg) => msg.ordering?.seq);
}

/** The copy as a browser session receives it: its record names, for this receiver, the sequence sent it before. */
function sessionCopy(seq: number, priorSeq: number, ttlMs = 60_000): ALMessage {
    const { ordering, ...message } = copy(seq, 0, undefined, ttlMs);
    return { ...message, ordering: { orderingKey: ordering!.orderingKey, seq, priorSeqByRecipient: { [INBOUND_TEST_SELF_PEER_ID]: priorSeq } } };
}

/** The same copy with no origin record: its ordering names its key and sequence alone. */
function withoutOriginRecord(msg: ALMessage): ALMessage {
    return { ...msg, ordering: { orderingKey: msg.ordering!.orderingKey, seq: msg.ordering!.seq } };
}

/** The same copy on the track of another ordering key. */
function onOrderingKey(orderingKey: string, msg: ALMessage): ALMessage {
    return { ...msg, ordering: { ...msg.ordering!, orderingKey } };
}

/** The inbound runtime as the WS server runs it: it orders every track it admits. */
function createEveryTrackRuntime(
    name: string,
    retention?: ALRuntimeStoreRetentionConfig,
    onResyncRequired?: (resync: ALInboundResyncRequired) => void
): InboundTestRuntime {
    return createInboundTestRuntime({
        carrier: 'ws',
        orderingObserver: 'every-track',
        canDispatchMessage: () => true,
        stores: createInboundTestStores({
            namespace: name,
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver(),
            retention
        }),
        random: () => 0,
        effectWorkerId: name,
        onResyncRequired
    });
}

async function admitAndRun(fixture: InboundTestRuntime, msg: ALMessage): Promise<void> {
    await fixture.runtime.admitIncomingMessage(msg, INBOUND_TEST_SOURCE);
    await runInboundWorkDueNow(fixture);
}

/**
 * A browser origin's WS-leg copy at the WS server: its sequence, the carrier prior it states, its key, if any, and its
 * lifetime, `null` for one that names no deadline.
 */
function copy(seq: number, carrierPriorSeq: number, supersedenceKey?: string, ttlMs: number | null = 60_000): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: INBOUND_TEST_SENDER_PEER_ID,
        route: { topicId: 'chat', resourceId: String(seq), contextId: 'room' },
        groupRef: ROOM,
        typeId: 'chat.message.v1',
        resource: { text: String(seq) },
        options: {
            ack: 'none',
            reliability: 'at-least-once',
            ...(ttlMs === null ? {} : { ttlMs }),
            ...(supersedenceKey === undefined ? {} : {
                qos: { supersedence: { algo: 'latest-wins', opts: { supersedenceKey } } }
            })
        }
    });
    const frozen = toALFrozenMulticastMessage(
        { ...message, id: { ...message.id, msgId: String(seq) } },
        { recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID], snapshotVersion: 1 }
    );
    return {
        ...frozen,
        ordering: {
            orderingKey: 'chat',
            seq,
            priorSeqByRecipient: {},
            originPriorSeqByRecipient: {},
            carrierPriorSeq
        }
    };
}
