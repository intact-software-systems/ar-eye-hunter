// @vitest-environment happy-dom
import '../../setup-browser-indexeddb.ts';

import {
    beforeEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { deleteExpiredBrowserALRuntimeEntries } from '@shared-web/browser/al-runtime/browser-al-runtime-cleanup.ts';
import {
    BROWSER_AL_RUNTIME_STORE_NAME,
    toBrowserALRuntimeDbName
} from '@shared-web/browser/al-runtime/browser-al-runtime-identity.ts';
import { resolveBrowserSessionALInboundRuntimeStores } from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import {
    AL_ADMISSION_SCHEMA_ID,
    AL_ADMISSION_SCHEMA_KEY
} from '@shared/alm/open-indexed-db-admission-database.ts';
import type { ALStorageEvent } from '@shared/alm/storage/al-storage-event.ts';
import { readIndexedDbRequest, readIndexedDbTransaction } from '@shared/persistence/indexed-db-request.ts';
import { createScriptedTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';

import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { openRecoveryOwner } from '../websocket/ws-recovery-owner-fixture.ts';
import { openAdmissionDatabaseInAnotherDocument } from './open-admission-database-in-another-document.ts';

const OTHER_BUILD_SCHEMA_ID = 'rallar-alm-other-build';
const OTHER_BUILD_OUTBOUND_ROW = { key: 'other-build:browser-ws-client:outbound', value: 'unsent', expireAtTimestamp: Number.MAX_SAFE_INTEGER };
const OTHER_BUILD_INBOUND_ROW = { key: 'other-build:browser-session-inbound:inbound', value: 'unreleased', expireAtTimestamp: Number.MAX_SAFE_INTEGER };

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    vi.spyOn(Date, 'now').mockImplementation(() => vi.getMockedSystemTime()!.getTime());
    onTestFinished(() => {
        vi.clearAllTimers();
        vi.restoreAllMocks();
        vi.useRealTimers();
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });
});

// The sweep opens the database of every scope, so a page of one scope reclaims another scope's before a connect to it.
it.each(
    [
        { reclaimedBy: 'the connect', sweep: 'none' },
        { reclaimedBy: 'a sweep of its scope before the connect', sweep: 'same-scope' },
        { reclaimedBy: 'a sweep from another scope before the connect', sweep: 'other-scope' }
    ] as const
)(
    'reclaims a database another build wrote by $reclaimedBy, states the count, reports the reset to the connect, and admits a durable send at once',
    async ({ sweep }) => {
        vi.stubGlobal('WebSocket', TestWebSocket);
        const scope = { applicationId: 'reclaim', workspaceId: crypto.randomUUID() };
        const dbName = toBrowserALRuntimeDbName(scope);
        await seedOtherBuildDatabase(dbName);
        const events: ALStorageEvent[] = [];
        const sessionId = crypto.randomUUID();

        if (sweep !== 'none') {
            const currentScope = sweep === 'same-scope' ? scope : { applicationId: 'reclaim', workspaceId: crypto.randomUUID() };
            await deleteExpiredBrowserALRuntimeEntries({ currentScope, storage: (event) => events.push(event), nowMs: Date.now() });
        }
        const owner = await openRecoveryOwner({
            scope,
            sessionId,
            principalId: sessionId,
            faults: createScriptedTransportFaultPort(),
            beforeOpenDelayMs: 0,
            storage: (event) => events.push(event),
            ownWsConnectionGeneration: { readKnown: () => `ws-generation-${sessionId}` }
        });
        const sendVerdict = await owner.service.enqueueOutboxIfAbsent(createDurableMessage(sessionId)).then((sent) => sent.verdict, toFailure);
        const inboundStore = await resolveBrowserSessionALInboundRuntimeStores(sessionId).admissionStore.ready().then(() => 'ready', toFailure);
        await owner.drain();

        expect({
            sendVerdict,
            inboundStore,
            resets: events.filter((event) => event.kind === 'reset').map((event) => event.event),
            recoveries: events.filter((event) => event.kind === 'recovery')
        }).toEqual({
            sendVerdict: expect.objectContaining({ kind: 'admitted', durable: true }),
            inboundStore: 'ready',
            resets: [{
                dbName,
                schemaId: AL_ADMISSION_SCHEMA_ID,
                reason: 'schema-mismatch',
                foundSchemaId: OTHER_BUILD_SCHEMA_ID,
                deletedRecords: 3
            }],
            recoveries: [
                { kind: 'recovery', storeId: `browser-ws-client:${sessionId}`, outcome: { kind: 'storage-reset', reason: 'schema-mismatch' } },
                { kind: 'recovery', storeId: `browser-ws-client-checkpoint:${sessionId}`, outcome: { kind: 'storage-reset', reason: 'schema-mismatch' } }
            ]
        });
        const rows = await readRuntimeRows(dbName);
        expect(rows).toContainEqual(expect.objectContaining({ key: AL_ADMISSION_SCHEMA_KEY, value: AL_ADMISSION_SCHEMA_ID }));
        expect(rows).not.toContainEqual(OTHER_BUILD_OUTBOUND_ROW);
        expect(rows).not.toContainEqual(OTHER_BUILD_INBOUND_ROW);
    }
);

function toFailure(error: Error): string {
    return `${error.name}: ${error.message}`;
}

function createDurableMessage(sessionId: string) {
    return {
        ...newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: sessionId,
            route: { topicId: 'reclaim', contextId: 'room', resourceId: 'one' },
            toPeerId: 'receiver',
            typeId: 'reclaim.original',
            resource: { original: true },
            options: {
                ttlMs: 30_000,
                qos: { durability: { algo: 'local-outbox' } }
            }
        }),
        delivery: { reliability: 'at-least-once', ack: 'none' }
    } as const;
}

/** The identity row and one unsent outbound row and one unreleased inbound row, as a tab of another build left them. */
async function seedOtherBuildDatabase(dbName: string): Promise<void> {
    const db = await openAdmissionDatabaseInAnotherDocument({
        dbName,
        storeName: BROWSER_AL_RUNTIME_STORE_NAME,
        schemaId: OTHER_BUILD_SCHEMA_ID,
        onStorageReset: () => {}
    });
    const transaction = db.transaction(BROWSER_AL_RUNTIME_STORE_NAME, 'readwrite');
    transaction.objectStore(BROWSER_AL_RUNTIME_STORE_NAME).put(OTHER_BUILD_OUTBOUND_ROW);
    transaction.objectStore(BROWSER_AL_RUNTIME_STORE_NAME).put(OTHER_BUILD_INBOUND_ROW);
    await readIndexedDbTransaction(transaction, async () => {});
    db.close();
}

async function readRuntimeRows(dbName: string): Promise<readonly object[]> {
    const db = await readIndexedDbRequest(indexedDB.open(dbName));
    try {
        return await readIndexedDbRequest(db.transaction(BROWSER_AL_RUNTIME_STORE_NAME).objectStore(BROWSER_AL_RUNTIME_STORE_NAME).getAll());
    }
    finally {
        db.close();
    }
}
