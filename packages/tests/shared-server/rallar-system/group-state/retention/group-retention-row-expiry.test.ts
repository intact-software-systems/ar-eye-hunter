import {
    afterEach,
    describe,
    expect,
    it
} from 'vitest';

import { IDEMPOTENT_NAMESPACE } from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { groupStateIdempotencyStorageKey } from '@shared-server/rallar-system/group-state/persistence/idempotency/group-idempotency-storage-key.ts';

import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import {
    commitRetention,
    createRetentionDatabaseFixture,
    RETENTION_REF,
    seedRetentionRoom,
    type RetentionDatabaseFixture
} from './group-retention-database-fixture.ts';

const ARCHIVED_ROOM_LIFETIME_MS = 604_800_000;
/** Between a command's capture and its attempt: the end counts from the attempt. */
const QUEUED_MS = 250;

let fixture: RetentionDatabaseFixture | undefined;

afterEach(async () => {
    await fixture?.storage.close();
    fixture = undefined;
});

describe('the end of the rows a retention write leaves', () => {
    it('ends every publication and receipt one finished-retention window after its attempt', async () => {
        fixture = await createRetentionDatabaseFixture();
        await seedRetentionRoom(fixture);
        const steps = [
            { requestId: 'observe-empty', waitMs: 0, publications: 1 },
            // The state event, and the notice to the room's one active member (D1202).
            { requestId: 'archive-empty', waitMs: 1_000, publications: 2 },
            { requestId: 'delete-archived', waitMs: ARCHIVED_ROOM_LIFETIME_MS, publications: 1 }
        ];
        for (const { requestId, waitMs, publications } of steps) {
            fixture.nowEpochMs += waitMs;
            const queuedBefore = await readQueuedExpiries(fixture);
            const ingress = fixture.retention.capture({ groupRef: RETENTION_REF, requestId, observedAtEpochMs: fixture.nowEpochMs });
            fixture.nowEpochMs += QUEUED_MS;
            const read = await fixture.retention.read(ingress, { attemptCount: 1, traceId: 'trace-group-retention-row-expiry' });
            const computed = fixture.retention.compute(read);
            expect(fixture.retention.validate(read, computed)).toEqual([]);
            await commitRetention(fixture, computed);

            const windowEnd = fixture.nowEpochMs + TEST_APP_INBOX_FINISHED_RETENTION_MS;
            const written = [...await readQueuedExpiries(fixture)].filter(([resourceId]) => !queuedBefore.has(resourceId));
            const receipt = await fixture.runtime.findEntry(
                IDEMPOTENT_NAMESPACE,
                groupStateIdempotencyStorageKey(RETENTION_REF, ingress.commandId)
            );
            expect({ requestId, publications: written.map(([, expiresAtEpochMs]) => expiresAtEpochMs), receipt: receipt?.expireAtTimestamp })
                .toEqual({ requestId, publications: Array(publications).fill(windowEnd), receipt: windowEnd });
        }
    }, 30_000);
});

async function readQueuedExpiries({ storage }: RetentionDatabaseFixture): Promise<ReadonlyMap<string, number>> {
    const rows = await storage.sql<readonly { ri_resource_id: string; expires_at_epoch_ms: string; }[]>`
        select ri_resource_id, floor(extract(epoch from expire_ts) * 1000)::bigint::text as expires_at_epoch_ms from resource_inbox`;
    return new Map(rows.map((row) => [row.ri_resource_id, Number(row.expires_at_epoch_ms)]));
}
