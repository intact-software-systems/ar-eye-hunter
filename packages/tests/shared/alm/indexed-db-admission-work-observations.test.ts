import { Temporal } from '@js-temporal/polyfill';
import { expect, it } from 'vitest';

import { newALEventRoute, newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { IndexedDbAdmissionBackend } from '@shared/alm/indexed-db-admission-backend.ts';
import { AL_ADMISSION_SCHEMA_ID } from '@shared/alm/open-indexed-db-admission-database.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';

import '../../setup-browser-indexeddb.ts';

it('commits queue-only ownership despite an unrelated metadata commit', async () => {
    const backend = new IndexedDbAdmissionBackend({
        transactionTimings: undefined,
        schemaId: AL_ADMISSION_SCHEMA_ID,
        onStorageReset: () => {},
        dbName: `work-observation-${crypto.randomUUID()}`,
        storeName: 'entries',
        nowMs: Date.now,
        workNowMs: Date.now,
        newWriteToken: crypto.randomUUID.bind(crypto),
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const entry = workEntry();
    await expect(backend.write(async (tx) => {
        expect(await tx.readWork(entry.key)).toBeUndefined();
        await backend.write((other) => other.set('unrelated', 'changed'));
        tx.writeWork(entry);
        return 'owned';
    })).resolves.toBe('owned');
    expect((await backend.workQueue.getItem(entry.key))?.resource).toBe(entry.resource);
    expect(await backend.read('unrelated', String)).toBe('changed');
});

it.each(['read', 'list'] as const)('guards a metadata %s even when only queue rows are written', async (operation) => {
    const backend = new IndexedDbAdmissionBackend({
        transactionTimings: undefined,
        schemaId: AL_ADMISSION_SCHEMA_ID,
        onStorageReset: () => {},
        dbName: `metadata-observation-${crypto.randomUUID()}`,
        storeName: 'entries',
        nowMs: Date.now,
        workNowMs: Date.now,
        newWriteToken: crypto.randomUUID.bind(crypto),
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const entry = workEntry();
    await expect(backend.write(async (tx) => {
        // The fence is per row: a read depends on the key it read, a list on the keys its prefix
        // returned, so the interleaved write below moves exactly one observation in either shape.
        operation === 'read'
            ? await tx.read('authority:new', String)
            : await tx.list('authority:', String);
        await tx.readWork(entry.key);
        await backend.write((other) => other.set('authority:new', 'revoked'));
        tx.writeWork(entry);
    })).rejects.toMatchObject({ name: 'ALAdmissionBackendConflictError' });
    expect(await backend.workQueue.getItem(entry.key)).toBeUndefined();
    expect(await backend.read('authority:new', String)).toBe('revoked');
});

it('guards every queue observation and atomically aborts sibling ownership on replacement', async () => {
    const backend = new IndexedDbAdmissionBackend({
        transactionTimings: undefined,
        schemaId: AL_ADMISSION_SCHEMA_ID,
        onStorageReset: () => {},
        dbName: `queue-race-${crypto.randomUUID()}`,
        storeName: 'entries',
        nowMs: Date.now,
        workNowMs: Date.now,
        newWriteToken: crypto.randomUUID.bind(crypto),
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const entry = workEntry();
    const sibling = workEntry();
    await expect(backend.write(async (tx) => {
        await tx.readWork(entry.key);
        await tx.readWork(sibling.key);
        await backend.workQueue.enqueue(entry);
        tx.writeWork({ ...entry, resource: 'loser' });
        tx.writeWork(sibling);
    })).rejects.toMatchObject({ name: 'ALAdmissionBackendConflictError' });
    expect((await backend.workQueue.getItem(entry.key))?.resource).toBe(entry.resource);
    expect(await backend.workQueue.getItem(sibling.key)).toBeUndefined();
});

function workEntry() {
    return QueueBoxUtilities.toResourceEntryFromMsg(
        newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: newALEventRoute('test', crypto.randomUUID()),
            toPeerId: 'receiver',
            typeId: 'test',
            resource: { value: 1 }
        }),
        'TEST_WORK',
        Temporal.Now.instant()
    );
}

it('permits post-deadline bookkeeping when no execution admission deadline applies', async () => {
    const nowMs = 1_800_000_001_000;
    const backend = new IndexedDbAdmissionBackend({
        transactionTimings: undefined,
        schemaId: AL_ADMISSION_SCHEMA_ID,
        onStorageReset: () => {},
        dbName: `late-control-${crypto.randomUUID()}`,
        storeName: 'entries',
        nowMs: () => nowMs,
        workNowMs: () => nowMs,
        newWriteToken: crypto.randomUUID.bind(crypto),
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const entry = workEntry();
    await expect(backend.write(async (tx) => {
        await tx.readWork(entry.key);
        tx.writeWork(entry);
        await tx.set('late-control', 'recorded', nowMs + 60_000);
        return 'recorded';
    }, null)).resolves.toBe('recorded');
    expect(await backend.read('late-control', String)).toBe('recorded');
    expect((await backend.workQueue.getItem(entry.key))?.resource).toBe(entry.resource);
});

it('runs its work queue on the work clock, so a work page reads while the expiry clock has ended', async () => {
    const workNowMs = 1_800_000_000_000;
    const backend = new IndexedDbAdmissionBackend({
        transactionTimings: undefined,
        schemaId: AL_ADMISSION_SCHEMA_ID,
        onStorageReset: () => {},
        dbName: `work-clock-${crypto.randomUUID()}`,
        storeName: 'entries',
        nowMs: () => {
            throw new Error('Expiry clock ended.');
        },
        workNowMs: () => workNowMs,
        newWriteToken: crypto.randomUUID.bind(crypto),
        observer: createPassThroughIndexedDbOperationObserver()
    });
    const entry = { ...workEntry(), nextTs: Temporal.Instant.fromEpochMilliseconds(workNowMs - 1) };
    await backend.workQueue.enqueue(entry);

    const page = await backend.workQueue.readWorkPage({
        typeId: entry.typeId,
        status: entry.status,
        maxToRead: 16,
        order: 'due',
        cursor: null
    });

    expect(page.entries.map((observed) => observed.resource)).toEqual([entry.resource]);
});
