import {
    afterAll,
    beforeAll,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { toALInboundMessageOwnerKey } from '@shared/alm/inbound/al-inbound-source-validation.ts';

import {
    createInboundTestMessage,
    createInboundTestOrderedDelivery,
    INBOUND_TEST_SENDER_PEER_ID
} from '../../../shared/alm/inbound-runtime-test-fixture.ts';
import { readInboundTestMessageOwner } from '../../../shared/alm/read-inbound-test-message-owner.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl,
    type PostgresSql
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import {
    admitPostgresInboundTestMessage,
    createPostgresInboundAdmissionStore,
    createPostgresInboundBackendStores
} from './test-support/create-postgres-inbound-admission-store.ts';
import {
    deletePostgresRunRows,
    NO_POSTGRES_RUN_ROWS,
    readPostgresRunRowCounts
} from './test-support/delete-postgres-run-rows.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;
const RUN_ID = `al-inbound-delivery-completion-${crypto.randomUUID()}`;
const NAMESPACE = `inbound-delivery-completion-${RUN_ID}`;

describe('Postgres inbound delivery completion', () => {
    let completing: PostgresSql | undefined;
    let admitting: PostgresSql | undefined;

    beforeAll(async () => {
        if (process.env.RALLAR_POSTGRES_INTEGRATION === '1') {
            completing = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
            admitting = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
        }
    });

    afterAll(async () => {
        if (completing !== undefined && admitting !== undefined) {
            try {
                await deletePostgresRunRows(completing, RUN_ID);
                expect(await readPostgresRunRowCounts(completing, RUN_ID)).toEqual(NO_POSTGRES_RUN_ROWS);
            }
            finally {
                await completing.end();
                await admitting.end();
            }
        }
    });

    // The backend writes each row conditionally on the version its in-write read saw, so an admission that refreshes
    // the track's expiry inside that round trip made the completion conflict and its work hand the message over again.
    postgresIt('completes a delivery whose first write lost its row version to an expiry refresh', async () => {
        const completingStore = createPostgresInboundAdmissionStore(completing!, NAMESPACE);
        const admittingStore = createPostgresInboundAdmissionStore(admitting!, NAMESPACE);
        const first = createInboundTestMessage({ msgId: 'message-1', seq: 1 });
        const trackKey = toALOrderingTrackKey(first)!;
        await admitPostgresInboundTestMessage(completingStore, first);
        const original = (await readProgress(completingStore, first))!;
        const second = createInboundTestMessage({ msgId: 'message-2', seq: 2 });
        const later: ALMessage = { ...second, constraints: { expiresAtMs: original.expireAtTimestamp + 60_000 } };
        const begin = completing!.begin;
        const held = vi.spyOn(completing!, 'begin').mockImplementationOnce(async (write) => {
            await admitPostgresInboundTestMessage(admittingStore, later);
            return await begin(write);
        });
        onTestFinished(() => held.mockRestore());

        expect(await createInboundTestOrderedDelivery(completingStore).complete(first, 'delivered')).toEqual({
            kind: 'completed',
            position: { trackKey, completedThrough: 1 }
        });

        const refreshed = (await readProgress(completingStore, first))!;
        expect(refreshed.expireAtTimestamp).toBeGreaterThan(original.expireAtTimestamp);
        expect(refreshed.completedThrough).toBe(1);
        expect(await completingStore.readBufferedRelease({ trackKey, seq: 1, nowMs: Date.now() })).toBeUndefined();
    });

    // The owner row is no fence of the completion: its write reads the row in the store's callback, before the
    // transaction, and the row is updated only at the revision that read saw.
    postgresIt('loses a completion without a delivery to an owner row another connection moved after its read, and completes on the next attempt', async () => {
        const namespace = `${NAMESPACE}:owner-mark`;
        const { backend, stores: { admissionStore: completingStore } } = createPostgresInboundBackendStores(completing!, namespace);
        const held = createInboundTestMessage({ msgId: 'owner-moved', seq: 2 });
        const predecessor = createInboundTestMessage({ msgId: 'owner-moved-predecessor', seq: 1 });
        for (const message of [held, predecessor]) {
            await admitPostgresInboundTestMessage(completingStore, message);
        }
        const orderedDelivery = createInboundTestOrderedDelivery(completingStore);
        expect(await orderedDelivery.complete(predecessor, 'delivered')).toMatchObject({ kind: 'completed' });
        const ownerRow = { backend, namespace, msgId: 'owner-moved', senderId: INBOUND_TEST_SENDER_PEER_ID };
        const moved = { ...await readInboundTestMessageOwner(ownerRow), supersedenceKey: 'moved-after-read' };
        const begin = completing!.begin;
        const hold = vi.spyOn(completing!, 'begin').mockImplementationOnce(async (write) => {
            await new PSqlRuntimeStateRepository(admitting!).upsert({
                namespace,
                key: toALInboundMessageOwnerKey(namespace, 'owner-moved', INBOUND_TEST_SENDER_PEER_ID),
                value: JSON.stringify(moved),
                expireAtTimestamp: Date.now() + 60_000
            });
            return await begin(write);
        });
        onTestFinished(() => hold.mockRestore());

        expect(await orderedDelivery.complete(held, 'undelivered')).toEqual({
            kind: 'completed',
            position: { trackKey: toALOrderingTrackKey(held), completedThrough: 2 }
        });

        // A write over the stale read would restore its null supersedence key.
        expect(await readInboundTestMessageOwner(ownerRow)).toMatchObject({
            supersedenceKey: 'moved-after-read',
            deliveredLocally: false
        });
    });
});

async function readProgress(store: ALInboundAdmissionStore, message: ALMessage) {
    const trackKey = toALOrderingTrackKey(message)!;
    const track = await store.readOrderingTrack({ trackKey, message: message.id, nowMs: Date.now() });
    return track.observations.deliveryProgress?.value;
}
