import { afterEach, describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import type { ALRuntimeStoreRetentionConfig } from '@shared/alm/ALStoreRetention.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import {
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

const ROOM = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room' };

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
    // at 2 delivers 4 before 5: 4's slot is rewritten in that commit to wait on the position it was released at.
    it('delivers a stored copy whose WS send ended before the copy released past it', async () => {
        const delivered = await admitInOrder([copy(1, 0), copy(4, 3), copy(5, 2), copy(2, 1)]);

        expect(delivered).toEqual([1, 2, 4, 5]);
    });

    // 1 and 2 are delivered when 5 arrives: the arrival releases the stored 4 first, its slot rewritten to wait on 2.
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

    // 3 waits on 2 and expires before 2 arrives; 4 names 3. 2's release passes 3, which has no stored slot, and releases
    // 4 at 2. Released at 3, 4 waited on a sequence no delivery completes: 4 and 5 ended resync-required, as on main.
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

    // 6 names 3 and expires before 2 arrives, so 2's release passes the deleted 3 and stops there: the track rests on a
    // sequence no delivery completes. 8 names 3 and releases the stored 5 and 7 first. The arriving copy waits on that
    // position, as on every track the WS server orders; the lowest copy released before it waits there with it.
    it('makes the lowest stored copy released at a position a deleted slot holds wait there, as the arriving copy does', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_800_000_000_000);
        const fixture = createEveryTrackRuntime('carrier-prior-below-position-deleted-position');
        for (const msg of [copy(1, 0), copy(3, 2, 'K'), copy(6, 3, undefined, 2_000), copy(7, 6, 'K'), copy(5, 4)]) {
            await admitAndRun(fixture, msg);
        }
        vi.setSystemTime(1_800_000_003_000);
        await admitAndRun(fixture, copy(2, 1));
        const arriving = copy(8, 3);
        const { admissionStore } = fixture.stores;
        const surface = await readInboundTestDecisionSurface(admissionStore, arriving);
        const bundle = await readInboundTestAdmission(admissionStore, arriving, 'every-track');
        fixture.runtime.dispose();

        expect(surface.orderingSnapshot?.lastContiguousSeq).toBe(3);
        expect(surface.bufferedSnapshots.map((slot) => slot.seq)).toEqual([5, 7]);
        expect(bundle.mutations.flatMap((mutation) =>
            mutation.kind === 'set-buffered'
                ? [[mutation.snapshot.seq, mutation.snapshot.plan.orderingRuntime.status, mutation.snapshot.plan.orderingRuntime.priorSeq]]
                : []
        )).toEqual([[8, 'omitted', 3], [5, 'omitted', 3], [7, 'omitted', 5]]);
    });

    // The track rests on a sequence with no stored slot, which no delivery completes: 2's release steps over it last,
    // where the copy that waited on it expired first, or it is the copy that expired. Every copy after it waits on it,
    // so nothing more is delivered and the strict gate ends each `resync-required`, as on main. On the deleted form the
    // stored 5 and 7 released with 8 end so too, where main keeps them held until they expire (pinned above).
    it.each([
        {
            form: 'a slot a newer copy of its key deleted',
            held: () => [copy(1, 0), copy(3, 2, 'K'), copy(6, 3, undefined, 2_000), copy(7, 6, 'K'), copy(5, 4)],
            later: () => [copy(2, 1), copy(8, 3), copy(9, 8)],
            delivered: [1, 2],
            ended: [8, 9]
        },
        {
            form: 'a held copy that expired, which the next copy names',
            held: () => [copy(1, 0), copy(3, 2), copy(4, 3, undefined, 2_000)],
            later: () => [copy(2, 1), copy(5, 4), copy(6, 5)],
            delivered: [1, 2, 3],
            ended: [5, 6]
        },
        {
            form: 'a held copy that expired, which the origin\'s walk passed',
            held: () => [copy(1, 0), copy(3, 2), copy(4, 3, undefined, 2_000)],
            later: () => [copy(2, 1), copy(5, 3), copy(6, 5)],
            delivered: [1, 2, 3],
            ended: [5, 6]
        }
    ])('ends each copy after a position resting on $form resync-required, and delivers nothing past it', async ({ held, later, delivered, ended }) => {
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
        expect(resyncs.map((resync) => resync.msg.ordering?.seq)).toEqual(expect.arrayContaining(ended));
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

    // The commit that releases 4 and rewrites its slot is guarded by the track it read: a copy committed on the track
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
    ])('keeps the stored copy $path rewrites and releases within the retention of that copy\'s owner row', async ({ copies, releasing }) => {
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

        const rewritten = bundle.mutations.find((mutation) => mutation.kind === 'set-buffered' && mutation.snapshot.seq === 4);
        expect(rewritten).toMatchObject({ snapshot: { plan: { orderingRuntime: { status: 'omitted', priorSeq: 2 } } } });
        expect(rewritten?.kind === 'set-buffered' ? rewritten.expireAtTimestamp : undefined)
            .toBeLessThanOrEqual(stored!.ownerRetainUntilMs);
    });
});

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
