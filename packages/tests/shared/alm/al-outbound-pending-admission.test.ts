import {
    beforeEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { IndexedDbAdmissionBackend } from '@shared/alm/indexed-db-admission-backend.ts';
import { AL_ADMISSION_SCHEMA_ID } from '@shared/alm/open-indexed-db-admission-database.ts';
import { createALOutboundAdmissionStore } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import '../../setup-browser-indexeddb.ts';
import {
    createDefaultOutboundTestRuntime,
    createOutboundMessage,
    holdOutboundClaims,
    loseOutboundCommitAttempts
} from './outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload } from './outbound-test-payload.ts';

beforeEach(() =>
    onTestFinished(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    })
);

it.each(['memory', 'indexeddb'] as const)('owns a real first-admission conflict through %s restart with one payload and the captured plan', async (kind) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_800_000_000_000);
    const dbName = `outbound-pending-${crypto.randomUUID()}`;
    const backend = kind === 'memory'
        ? new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now)
        : new IndexedDbAdmissionBackend({
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: dbName,
            storeName: 'entries',
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        });
    const options = {
        nowMs: Date.now,
        canonicalScope: 'outbound-pending',
        decodePrepared: decodeOutboundTestPayload,
        namespace: 'outbound-pending',
        backend,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention()
    };
    const store = createALOutboundAdmissionStore(options);
    const stores = { admissionStore: store, workQueue: backend.workQueue };
    // Another commit of the message wins its version fence inside each of its commit attempts, so the admission below
    // is told its own bundle conflicted and must retain a pending admission instead.
    loseOutboundCommitAttempts(store);
    const claims = holdOutboundClaims(stores);
    const original = createOutboundMessage('pending-unique-payload', { ttlMs: 10_000 });
    const initial = createDefaultOutboundTestRuntime({
        stores,
        queueEngine: new InboxOutboxEngine(),
        planOutgoingMessage: (msg) => ({
            msg: { ...msg, constraints: { ...msg.constraints, expiresAtMs: Date.now() + 1_000 } },
            dropReasonCode: undefined,
            lane: 'volatile',
            preparedMessages: [{ peer: 'captured' }],
            servedRecipientPeerIds: [['captured-recipient']]
        }),
        sendPreparedMessage: async () => {
            throw new Error('No initial dispatch');
        }
    });
    const result = await initial.enqueueIfAbsent(original);
    expect(result.verdict).toEqual({ kind: 'pending' });
    expect(await store.readSentMessage(original.id.msgId)).toBeUndefined();
    expect((await initial.enqueueIfAbsent(original)).verdict).toEqual({ kind: 'pending' });
    expect(await store.readSentMessage(original.id.msgId)).toBeUndefined();
    await initial.dispose();
    await claims.release(initial);
    vi.restoreAllMocks();
    const rows = await Promise.all((await backend.workQueue.getAllKeys()).map((key) => backend.workQueue.getItem(key)));
    expect(rows.filter((row) => row?.resource.includes('pending-unique-payload'))).toHaveLength(1);
    expect(rows.filter((row) => row?.resource.includes('"kind":"admit-message"'))).toHaveLength(1);
    const restartedBackend = kind === 'memory'
        ? backend
        : new IndexedDbAdmissionBackend({
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: dbName,
            storeName: 'entries',
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        });
    const restartedStore = createALOutboundAdmissionStore({ ...options, backend: restartedBackend });
    const engine = new InboxOutboxEngine();
    onTestFinished(() => engine.stop());
    const sent: string[] = [];
    const restarted = createDefaultOutboundTestRuntime({
        stores: { admissionStore: restartedStore, workQueue: restartedBackend.workQueue },
        queueEngine: engine,
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [{ peer: 'changed' }],
            servedRecipientPeerIds: [['changed-recipient']]
        }),
        sendPreparedMessage: async (prepared, _phase, lifecycle) => {
            sent.push(prepared.peer);
            expect(lifecycle.expiresAtMs).toBe(1_800_000_001_000);
            return { status: 'sent', submissionAttempted: true };
        }
    });
    await restarted.ready();
    await expect.poll(async () => {
        await engine.runOnce();
        return sent;
    }).toEqual(['captured']);
    // The replay planned nothing: the stored row alone says whom its copy serves.
    const sendRows = (await Promise.all(
        (await restartedBackend.workQueue.getAllKeys()).map((key) => restartedBackend.workQueue.getItem(key))
    )).filter((row) => row?.resource.includes('"kind":"send-prepared"'));
    expect(sendRows.map((row) => JSON.parse(row!.resource).payload.servedRecipientPeerIds)).toEqual([[
        'captured-recipient'
    ]]);
    const duplicate = await restarted.enqueueIfAbsent(original);
    expect(duplicate.verdict).toEqual({ kind: 'duplicate' });
    await engine.runOnce();
    expect(sent).toEqual(['captured']);
    expect((await restartedStore.readSentMessage(original.id.msgId))?.msg.constraints?.expiresAtMs).toBe(1_800_000_001_000);
});

it('answers pending for a retained admission whose policy names admitted connections, and keeps them in its sent row', async () => {
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now);
    const store = createALOutboundAdmissionStore({
        nowMs: Date.now,
        canonicalScope: 'outbound-pending',
        decodePrepared: decodeOutboundTestPayload,
        namespace: 'outbound-pending',
        backend,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention()
    });
    const stores = { admissionStore: store, workQueue: backend.workQueue };
    loseOutboundCommitAttempts(store);
    const claims = holdOutboundClaims(stores);
    const original = createOutboundMessage('pending-admitted-connections', { ttlMs: 10_000 });
    const engine = new InboxOutboxEngine();
    onTestFinished(() => engine.stop());
    const sent: string[] = [];
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        queueEngine: engine,
        planOutgoingMessage: () => {
            throw new Error('Every admission states its plan');
        },
        sendPreparedMessage: async (prepared) => {
            sent.push(prepared.peer);
            return { status: 'sent', submissionAttempted: true };
        }
    });
    const plan = {
        msg: original,
        dropReasonCode: undefined,
        lane: 'volatile' as const,
        preparedMessages: [{ peer: 'captured' }],
        admittedAudience: ['session-a', 'session-b']
    };
    const admittedConnections = { 'session-a': { generationId: 'generation-a', generationVersion: 2 } };
    expect((await runtime.enqueueIfAbsent(original, plan)).verdict).toEqual({ kind: 'pending' });
    // The same row as a later build's process retains it: its captured policy names the admitted connections.
    const retained = (await Promise.all((await backend.workQueue.getAllKeys()).map((key) => backend.workQueue.getItem(key))))
        .find((row) => row?.resource.includes('"kind":"admit-message"'))!;
    const work = JSON.parse(retained.resource);
    work.payload.policy.admittedConnections = admittedConnections;
    await backend.workQueue.replaceIfObserved(retained, { ...retained, resource: JSON.stringify(work) });

    expect(await runtime.enqueueIfAbsent(original, { ...plan, admittedConnections })).toMatchObject({
        verdict: { kind: 'pending' }
    });

    await claims.release(runtime);
    vi.restoreAllMocks();
    const drained = createDefaultOutboundTestRuntime({
        stores,
        queueEngine: engine,
        planOutgoingMessage: (msg) => ({ msg, dropReasonCode: undefined, lane: 'volatile', preparedMessages: [] }),
        sendPreparedMessage: async (prepared) => {
            sent.push(prepared.peer);
            return { status: 'sent', submissionAttempted: true };
        }
    });
    await drained.ready();
    await expect.poll(async () => {
        await engine.runOnce();
        return sent;
    }).toEqual(['captured']);
    await expect.poll(async () => (await store.readStoredMessage(original.id.msgId))?.policy).toMatchObject({
        admittedAudience: ['session-a', 'session-b'],
        admittedConnections
    });
});
