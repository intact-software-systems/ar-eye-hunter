import { afterEach, describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import type { ALRuntimeStoreRetentionConfig } from '@shared/alm/ALStoreRetention.ts';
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
            copies: () => [copy(1, 0), copy(4, 3, undefined, false), copy(5, 2)],
            releasing: () => copy(2, 1)
        },
        {
            path: 'an arrival',
            copies: () => [copy(1, 0), copy(2, 1), copy(4, 3, undefined, false)],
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
function createEveryTrackRuntime(name: string, retention?: ALRuntimeStoreRetentionConfig): InboundTestRuntime {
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
        onResyncRequired: undefined
    });
}

async function admitAndRun(fixture: InboundTestRuntime, msg: ALMessage): Promise<void> {
    await fixture.runtime.admitIncomingMessage(msg, INBOUND_TEST_SOURCE);
    await runInboundWorkDueNow(fixture);
}

/**
 * A browser origin's WS-leg copy at the WS server: its sequence, the carrier prior it states, its key, if any, and
 * whether it names a deadline.
 */
function copy(seq: number, carrierPriorSeq: number, supersedenceKey?: string, expires = true): ALMessage {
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
            ...(expires ? { ttlMs: 60_000 } : {}),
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
