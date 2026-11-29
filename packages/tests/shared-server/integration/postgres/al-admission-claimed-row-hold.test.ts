import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    onTestFinished
} from 'vitest';

import { PSqlAdmissionWorkBackend } from '@shared-server/al-runtime/postgres/p-sql-admission-work-backend.ts';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import {
    EntityStatus,
    type Key,
    type ResourceEntry
} from '@shared/queuebox/ResourceEntry.ts';

import { createWorkerHold } from '../../../shared/alm/create-worker-hold.ts';
import { createResourceInboxTestStorage } from '../../queuebox/resource-inbox-test-storage.ts';
import { holdPostgresCommit } from './test-support/hold-postgres-commit.ts';
import { racePastHeldCommit } from './test-support/race-past-held-commit.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

const WORK_TYPE = 'alm-work';
/** Far longer than one uncontended recovery pass; a recovery still running after it is waiting on a lock. */
const BLOCKED_AFTER_MS = 5_000;

/**
 * The dequeue commit's hold on a claimed row it does not rewrite. The hold checks every column of the claim and keeps
 * the row locked until COMMIT, and timed-out reservation recovery skips locked rows, so no other worker can take the
 * claim between the check and COMMIT. Without the lock, recovery could reclaim the row in that window and two
 * attempts of one message would both commit their effects.
 */
describe('Postgres ALM dequeue commit hold on a claimed row', () => {
    postgresIt('keeps a claimed row from timed-out recovery while the commit that holds it is open', async () => {
        const storage = await createResourceInboxTestStorage('alm_claimed_hold', 4, 'postgres');
        onTestFinished(() => storage.close());
        const queue = new PSqlQueueBox(createPSqlResourceInboxRepository(storage.sql, () => new Date()), Temporal.Now.instant);
        const hold = createWorkerHold();
        const heldBackend = new PSqlAdmissionWorkBackend({
            sql: holdPostgresCommit(storage.sql, hold),
            namespace: 'admission',
            nowMs: Date.now
        });
        const claimed = await claimEntry(queue);

        const { raced, racedResult: reclaimedWhileOpen } = await racePastHeldCommit({
            hold,
            startHeld: () =>
                heldBackend.write(async (write) => {
                    await write.readClaimedWork(claimed);
                    await write.setFence('version', 1);
                }),
            startRaced: () => reclaimTimedOutEntries(queue),
            blockedAfterMs: BLOCKED_AFTER_MS
        });
        const reclaimedAfterCommit = await reclaimTimedOutEntries(queue);

        expect(raced).toBe('finished');
        expect(reclaimedWhileOpen.size).toBe(0);
        expect(await heldBackend.read('version', (value) => value)).toBe(1);
        expect([...reclaimedAfterCommit.values()].map((entry) => entry.dequeueAudit.attempts)).toEqual([
            claimed.dequeueAudit.attempts + 1
        ]);
    }, 60_000);
});

async function claimEntry(queue: PSqlQueueBox): Promise<ResourceEntry> {
    await queue.enqueue(createEntry());
    const [claimed] = (await queue.reserveEntries({
        typeIds: new Set([WORK_TYPE]),
        statusIds: new Set([EntityStatus.NEW]),
        reservationInput: 1
    })).values();
    if (claimed === undefined) {
        throw new Error('Expected the enqueued entry to be claimed');
    }
    return claimed;
}

/** Recovery with no lease left: every reservation it can lock has timed out. */
async function reclaimTimedOutEntries(queue: PSqlQueueBox): Promise<Map<Key, ResourceEntry>> {
    return await queue.reserveTimeoutEntries({
        typeIds: new Set([WORK_TYPE]),
        reservationInput: 1,
        timeSinceStartTs: Temporal.Duration.from({ milliseconds: 0 })
    });
}

function createEntry(): ResourceEntry {
    return {
        key: { topicId: WORK_TYPE, resourceId: 'claimed', contextId: 'admission' },
        typeId: WORK_TYPE,
        resource: 'computed message',
        status: EntityStatus.NEW,
        audit: {
            date: Temporal.PlainTime.from('12:00:00'),
            createdBy: 'sender',
            createdTs: Temporal.PlainDateTime.from('2026-09-06T12:00:00'),
            expiryTs: Temporal.Instant.from('2099-01-01T00:00:00Z')
        },
        dequeueAudit: { attempts: 0 }
    };
}
