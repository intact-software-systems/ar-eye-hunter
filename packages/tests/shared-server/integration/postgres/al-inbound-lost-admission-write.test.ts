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
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALInboundCommitBundle } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { toALInboundMessageOwnerKey } from '@shared/alm/inbound/al-inbound-source-validation.ts';

import {
    createInboundTestMessage,
    createInboundTestOrderedDelivery,
    INBOUND_TEST_SENDER_PEER_ID,
    readInboundTestAdmission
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
const RUN_ID = `al-inbound-lost-admission-write-${crypto.randomUUID()}`;
const NAMESPACE = `inbound-lost-admission-write-${RUN_ID}`;

describe('Postgres inbound admission after a lost write', () => {
    let admitting: PostgresSql | undefined;
    let completing: PostgresSql | undefined;

    beforeAll(async () => {
        if (process.env.RALLAR_POSTGRES_INTEGRATION === '1') {
            admitting = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
            completing = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
        }
    });

    afterAll(async () => {
        if (admitting !== undefined && completing !== undefined) {
            try {
                await deletePostgresRunRows(admitting, RUN_ID);
                expect(await readPostgresRunRowCounts(admitting, RUN_ID)).toEqual(NO_POSTGRES_RUN_ROWS);
            }
            finally {
                await admitting.end();
                await completing.end();
            }
        }
    });

    // A fresh attempt is worth making only if its read sees the commit that beat the lost write: a read served from a
    // snapshot older than that commit would lose again, and the arrival would be parked however often it looked.
    postgresIt('reads the winner at once after an admission lost its row version to its predecessor\'s completion', async () => {
        const admittingStore = createPostgresInboundAdmissionStore(admitting!, NAMESPACE);
        const completingStore = createPostgresInboundAdmissionStore(completing!, NAMESPACE);
        const first = createInboundTestMessage({ msgId: 'message-1', seq: 1 });
        const second = createInboundTestMessage({ msgId: 'message-2', seq: 2 });
        await admitPostgresInboundTestMessage(admittingStore, first);
        const stale = await readInboundTestAdmission(admittingStore, second);
        expect(await createInboundTestOrderedDelivery(completingStore).complete(first, 'delivered', undefined)).toEqual({
            kind: 'completed',
            position: { trackKey: toALOrderingTrackKey(first), completedThrough: 1 }
        });

        expect(await admittingStore.commitBundle(stale)).toBe('conflict');
        const fresh = await readInboundTestAdmission(admittingStore, second);
        expect(await admittingStore.commitBundle(fresh)).toBe('committed');

        expect(stale.observations.deliveryProgress?.value?.completedThrough ?? 0).toBe(0);
        expect(fresh.observations.deliveryProgress?.value?.completedThrough).toBe(1);
        // The stale bundle would have written the track's progress back to 0, undoing the completion; the fresh one keeps 1.
        expect(readWrittenCompletedThrough(stale)).toBe(0);
        expect(readWrittenCompletedThrough(fresh)).toBe(1);
    });

    // The replaced message's owner row is no fence of the newer message's admission: the commit reads it in the
    // store's callback, before the transaction, and updates it only at the revision that read saw.
    postgresIt(
        'loses an admission that replaces a held message to the held message\'s owner row moved after its read, and commits on a fresh attempt',
        async () => {
            const namespace = `${NAMESPACE}:owner-mark`;
            const { backend, stores: { admissionStore } } = createPostgresInboundBackendStores(admitting!, namespace);
            const replaced = createInboundTestMessage({ msgId: 'replaced', seq: 2, supersedenceKey: 'feed-latest' });
            const replacing = createInboundTestMessage({ msgId: 'replacing', seq: 3, supersedenceKey: 'feed-latest' });
            await admitPostgresInboundTestMessage(admissionStore, replaced);
            const ownerRow = { backend, namespace, msgId: 'replaced', senderId: INBOUND_TEST_SENDER_PEER_ID };
            const moved = { ...await readInboundTestMessageOwner(ownerRow), supersedenceKey: 'moved-after-read' };
            const bundle = await readInboundTestAdmission(admissionStore, replacing);
            expect(bundle.mutations).toContainEqual(expect.objectContaining({ kind: 'mark-msg-owner-undelivered', msgId: 'replaced' }));
            const begin = admitting!.begin;
            const hold = vi.spyOn(admitting!, 'begin').mockImplementationOnce(async (write) => {
                await new PSqlRuntimeStateRepository(completing!).upsert({
                    namespace,
                    key: toALInboundMessageOwnerKey(namespace, 'replaced', INBOUND_TEST_SENDER_PEER_ID),
                    value: JSON.stringify(moved),
                    expireAtTimestamp: Date.now() + 60_000
                });
                return await begin(write);
            });
            onTestFinished(() => hold.mockRestore());

            expect(await admissionStore.commitBundle(bundle)).toBe('conflict');
            expect(await admissionStore.commitBundle(await readInboundTestAdmission(admissionStore, replacing))).toBe('committed');

            // A write over the stale read would restore its supersedence key.
            expect(await readInboundTestMessageOwner(ownerRow)).toMatchObject({
                supersedenceKey: 'moved-after-read',
                deliveredLocally: false
            });
        }
    );
});

/** The track progress the bundle would write. */
function readWrittenCompletedThrough(bundle: ALInboundCommitBundle): number | undefined {
    return bundle.mutations.flatMap((mutation) => mutation.kind === 'set-delivery-progress' ? [mutation.value.completedThrough] : [])[0];
}
