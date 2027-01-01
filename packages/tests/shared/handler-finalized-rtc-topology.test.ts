import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import {
    EntityStatus,
    type Key,
    type ResourceEntry
} from '@shared/queuebox/ResourceEntry.ts';

import { createResourceInboxQueryCapture } from './p-sql-resource-inbox-test-harness.ts';

async function release(reserved: ResourceEntry, current: ResourceEntry): Promise<ResourceEntry> {
    const observedReservation = { ...reserved, db: { id: '1' } };
    const storedCurrent = { ...current, db: { id: '1' } };
    const capture = createResourceInboxQueryCapture();
    const repository = createPSqlResourceInboxRepository(capture.sql, () => new Date());
    repository.reservations.releaseReserved = vi.fn(async () => [null]);
    repository.entries.findAnyByKey = vi.fn(async () => storedCurrent);
    repository.transaction = async (work) => await work(repository);
    const queue = new PSqlQueueBox(repository, Temporal.Now.instant);
    return firstValue(
        await queue.releaseEntries([{
            entry: observedReservation,
            disposition: {
                status: EntityStatus.COMPLETED,
                delayMs: null
            }
        }])
    );
}

describe('PostgreSQL handler-finalized RTC topology release', () => {
    it('accepts the exact canonical entry completed atomically by its handler', async () => {
        const reserved = createReservedRtcTopologyEntry();
        const current = complete(reserved);

        expect(await release(reserved, current)).toMatchObject({
            key: current.key,
            resource: current.resource,
            status: EntityStatus.COMPLETED
        });
    });

    it('rejects a different immutable RTC topology entry', async () => {
        const reserved = createReservedRtcTopologyEntry();
        const current = {
            ...complete(reserved),
            resource: reserved.resource.replace('group-revision', 'rtt-refresh')
        };

        await expect(release(reserved, current)).rejects.toMatchObject({
            code: 'resource-inbox-lost-reservation'
        });
    });
});

function createReservedRtcTopologyEntry(): ResourceEntry {
    const createdAtEpochMs = 1_000;
    const expireAtEpochMs = 253_402_300_799_999;
    const key = {
        topicId: 'app-outbox.rtc-topology',
        resourceId: 'rtc-work-1',
        contextId: 'rtc-group-1'
    };
    const senderId = 'rallar-server';
    const envelope = {
        type: 'RTC_TOPOLOGY_RECOMPUTE',
        topicId: key.topicId,
        resourceId: key.resourceId,
        contextId: key.contextId,
        senderId,
        data: {
            kind: 'group-revision',
            overlayId: '["app","workspace","group"]'
        }
    };
    const message = {
        id: { v: 4, msgId: key.resourceId, ts: createdAtEpochMs, senderId, traceId: 'trace-handler-finalized-rtc-topology' },
        route: key,
        constraints: { expiresAtMs: expireAtEpochMs },
        payload: {
            typeId: 'RTC_TOPOLOGY_RECOMPUTE',
            contentType: 'application/json',
            resource: JSON.stringify(envelope)
        },
        audit: { createdBy: senderId, createdTs: createdAtEpochMs }
    };
    const createdTs = Temporal.Instant.fromEpochMilliseconds(createdAtEpochMs)
        .toZonedDateTimeISO('UTC')
        .toPlainDateTime();
    return {
        key,
        resource: JSON.stringify(message),
        typeId: EnqueuedType.APP_OUTBOX,
        status: EntityStatus.RESERVED,
        audit: {
            date: createdTs.toPlainTime(),
            createdBy: senderId,
            createdTs,
            expiryTs: Temporal.Instant.fromEpochMilliseconds(expireAtEpochMs)
        },
        dequeueAudit: {
            attempts: 2,
            startTs: Temporal.Instant.fromEpochMilliseconds(1_050)
        }
    };
}

function complete(entry: ResourceEntry): ResourceEntry {
    return {
        ...entry,
        status: EntityStatus.COMPLETED,
        dequeueAudit: {
            ...entry.dequeueAudit,
            endTs: Temporal.Instant.fromEpochMilliseconds(1_100)
        }
    };
}

function firstValue(values: ReadonlyMap<Key, ResourceEntry>): ResourceEntry {
    const value = values.values().next().value;
    if (value === undefined) {
        throw new Error('Expected one released entry');
    }
    return value;
}
