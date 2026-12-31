import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_INBOX_RESERVATION_LEASE_MS } from '@shared-server/rallar-system/app-inbox/app-inbox-options.ts';
import { GroupRetentionService } from '@shared-server/rallar-system/group-state/retention/group-retention-service.ts';
import { startGroupRetentionReconciliation } from '@shared-server/rallar-system/group-state/retention/reconcile-group-retention.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { createManualTimers, type ManualTimers } from '../../../../shared/resilience/manual-timers.ts';
import { createAppInboxTestResilience } from '../../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import {
    createRetentionDatabaseFixture,
    RETENTION_REF,
    seedRetentionRoom,
    type RetentionDatabaseFixture
} from './group-retention-database-fixture.ts';
import { createRetentionInbox, type RetentionInboxFixture } from './group-retention-inbox-fixture.ts';

const MINUTE_MS = 60_000;
const ARCHIVED_ROOM_LIFETIME_MS = 604_800_000;

let fixture: RetentionDatabaseFixture;
let timers: ManualTimers;
let stops: (() => Promise<void>)[] = [];
let scanFailures: Error[] = [];

beforeEach(async () => {
    fixture = await createRetentionDatabaseFixture();
    // The scans of one test minute stay inside one clock minute.
    fixture.nowEpochMs -= fixture.nowEpochMs % MINUTE_MS;
    timers = createManualTimers(fixture.nowEpochMs);
    await seedRetentionRoom(fixture);
});

afterEach(async () => {
    const started = stops;
    stops = [];
    await Promise.all(started.map((stop) => stop()));
    await fixture.storage.close();
    const failures = scanFailures;
    scanFailures = [];
    expect(failures).toEqual([]);
});

describe('retention commands of several server processes', () => {
    it('leaves one command for a room and minute, whichever processes scan it', async () => {
        await startProcesses(['first', 'second', 'third']);

        await advance(MINUTE_MS);
        expect(await countCommands()).toBe(1);
        await advance(MINUTE_MS);
        expect(await countCommands()).toBe(2);
    }, 30_000);

    it('leaves no command for an archived room until its retirement is due', async () => {
        const [process] = await startProcesses(['only']);
        await advance(MINUTE_MS);
        await dequeue(process);
        await advance(MINUTE_MS);
        await dequeue(process);
        const archived = await fixture.repository.findGroup(RETENTION_REF);
        expect(archived?.status).toBe('archived');
        const commands = await countCommands();

        await advance(3 * MINUTE_MS);
        expect(await countCommands()).toBe(commands);

        fixture.nowEpochMs += ARCHIVED_ROOM_LIFETIME_MS;
        await advance(MINUTE_MS);
        expect(await countCommands()).toBe(commands + 1);
    }, 30_000);

    it('hands the shared command to another process once the lease of the one that held it is over', async () => {
        const [gone, survivor] = await startProcesses(['gone', 'survivor']);
        await advance(MINUTE_MS);
        expect(await countCommands()).toBe(1);
        // No further scan: only the command itself can bring the room its turn.
        await Promise.all(stops.map((stop) => stop()));
        const reserved = await gone.queue.reserveEntries({
            typeIds: InboxQueueReader.INBOX_DEQUEUE_TYPES,
            statusIds: new Set([EntityStatus.NEW]),
            reservationInput: { maxToReserve: 10, maxAttempts: 20 }
        });
        expect(reserved.size).toBe(1);

        await ageReservations(APP_INBOX_RESERVATION_LEASE_MS - 30_000);
        await dequeue(survivor);
        expect((await fixture.repository.findGroup(RETENTION_REF))?.emptySinceEpochMs).toBeNull();

        await ageReservations(30_000);
        await dequeue(survivor);
        expect((await fixture.repository.findGroup(RETENTION_REF))?.emptySinceEpochMs).toBe(fixture.nowEpochMs);
    }, 30_000);

    it('lets a room\'s next minute run after its last command failed for good', async () => {
        const [process] = await startProcesses(['only']);
        await advance(MINUTE_MS);
        const conflicts = vi.spyOn(fixture.repository, 'readPresenceSummaryEntries')
            .mockRejectedValue(new RuntimeStateWriteConflictError());
        for (let attempt = 0; attempt < 20; attempt += 1) {
            await dequeue(process);
        }
        expect(await fixture.storage.sql`select ri_status, ri_attempts from resource_inbox where ri_resource like '%GROUP_RETENTION_RECONCILE%'`)
            .toEqual([{ ri_status: EntityStatus.FAILED, ri_attempts: 20 }]);
        conflicts.mockRestore();

        await advance(MINUTE_MS);
        await dequeue(process);

        expect((await fixture.repository.findGroup(RETENTION_REF))?.emptySinceEpochMs).toBe(fixture.nowEpochMs);
    }, 30_000);
});

/** Each process scans once a minute, one second after the process before it. */
async function startProcesses(serviceIds: readonly string[]): Promise<RetentionInboxFixture[]> {
    const processes: RetentionInboxFixture[] = [];
    for (const serviceId of serviceIds) {
        const retention = new GroupRetentionService(
            {
                runtime: fixture.runtime,
                repository: fixture.repository,
                groupOwnedAppData: { read: async () => [] },
                groupDocuments: { readRoomDocuments: async () => [] }
            },
            { finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS, serviceId, now: () => fixture.nowEpochMs }
        );
        const process = createRetentionInbox(fixture, retention);
        processes.push(process);
        stops.push(startGroupRetentionReconciliation({
            repository: fixture.repository,
            enqueue: async (command) => {
                await process.inbox.enqueueGroupRetention(command);
            },
            timers,
            now: () => fixture.nowEpochMs,
            onFailure: (error) => scanFailures.push(error),
            intervalMs: MINUTE_MS,
            pageSize: 100
        }));
        await advance(1_000);
    }
    return processes;
}

async function advance(ms: number): Promise<void> {
    for (let passed = 0; passed < ms; passed += 1_000) {
        fixture.nowEpochMs += 1_000;
        await timers.advance(1_000);
    }
}

async function dequeue(process: RetentionInboxFixture): Promise<void> {
    await process.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createAppInboxTestResilience(0));
}

/** The lease is measured on the database clock, which the test cannot move. */
async function ageReservations(ms: number): Promise<void> {
    await fixture.storage.sql`
        update resource_inbox set start_ts = start_ts - (${ms} * interval '1 millisecond')
        where ri_status = 'RESERVED'`;
}

async function countCommands(): Promise<number> {
    const [{ commands }] = await fixture.storage.sql<readonly { commands: number; }[]>`
        select count(*)::int as commands from resource_inbox where ri_resource like '%GROUP_RETENTION_RECONCILE%'`;
    return commands;
}
