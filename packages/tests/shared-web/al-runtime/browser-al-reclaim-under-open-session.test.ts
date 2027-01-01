// @vitest-environment happy-dom
import '../../setup-browser-indexeddb.ts';

import {
    beforeEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import {
    BROWSER_AL_RUNTIME_STORE_NAME,
    toBrowserALRuntimeDbName,
    toBrowserSessionALInboundRuntimeStoreId,
    toBrowserWsClientALRuntimeStoreId
} from '@shared-web/browser/al-runtime/browser-al-runtime-identity.ts';
import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALStorageEvent } from '@shared/alm/storage/al-storage-event.ts';
import { createScriptedTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';

import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { openRecoveryOwner } from '../websocket/ws-recovery-owner-fixture.ts';
import { openAdmissionDatabaseInAnotherDocument } from './open-admission-database-in-another-document.ts';

const NEWER_BUILD_SCHEMA_ID = 'rallar-alm-newer-build';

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

// D1116 Q4: an open session of this build whose database a tab of another build reclaims under it answers its next
// durable send as a storage failure `superseded`, and its outbound and inbound stores state it on the storage port.
it('answers the next durable send as superseded, and both stores state it, when another build reclaims the database under an open session', async () => {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const batchFailures = vi.spyOn(console, 'error');
    const scope = { applicationId: 'reclaim-under-open', workspaceId: crypto.randomUUID() };
    const dbName = toBrowserALRuntimeDbName(scope);
    const events: ALStorageEvent[] = [];
    const sessionId = crypto.randomUUID();
    const owner = await openRecoveryOwner({
        scope,
        sessionId,
        principalId: sessionId,
        faults: createScriptedTransportFaultPort(),
        beforeOpenDelayMs: 0,
        storage: (event) => events.push(event),
        ownWsConnectionGeneration: { readKnown: () => `ws-generation-${sessionId}` }
    });
    const before = await owner.service.enqueueOutboxIfAbsent(createDurableMessage(sessionId, 'before')).then((sent) => sent.verdict, toFailure);
    await owner.drain();
    const eventsBefore = events.length;

    (await openAdmissionDatabaseInAnotherDocument({
        dbName,
        storeName: BROWSER_AL_RUNTIME_STORE_NAME,
        schemaId: NEWER_BUILD_SCHEMA_ID,
        onStorageReset: () => {}
    })).close();
    const after = await owner.service.enqueueOutboxIfAbsent(createDurableMessage(sessionId, 'after')).then((sent) => sent.verdict, toFailure);
    owner.service.onAnyInboxMessageDo('application', { onMessage: async () => {} });
    const incoming = await owner.service.acceptIncomingMessage(createIncomingMessage(sessionId)).then(
        () => 'answered',
        toFailure
    );
    await owner.drain();
    await vi.advanceTimersByTimeAsync(5_000);

    const superseded = {
        cause: 'superseded',
        detail: `ALM storage "${dbName}" does not match its required schema: schema identity differs or is missing`
    };
    const failing = (storeId: string) => expect.objectContaining({ kind: 'health', storeId, status: 'failing', lastFailure: superseded });
    expect({ before, after, incoming, eventsAfterReclaim: events.slice(eventsBefore) }).toEqual({
        before: expect.objectContaining({ kind: 'admitted', durable: true }),
        after: { kind: 'storage-unavailable', ...superseded },
        incoming: 'answered',
        eventsAfterReclaim: [
            failing(toBrowserWsClientALRuntimeStoreId(sessionId)),
            failing(toBrowserSessionALInboundRuntimeStoreId(sessionId))
        ]
    });
    expect(batchFailures).not.toHaveBeenCalledWith('ALM work batch failed', expect.anything());
});

function toFailure(error: Error): string {
    return `${error.name}: ${error.message}`;
}

function createIncomingMessage(sessionId: string) {
    return {
        ...newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'reclaim', contextId: 'room', resourceId: 'incoming' },
            toPeerId: sessionId,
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

function createDurableMessage(sessionId: string, resourceId: string) {
    return {
        ...newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: sessionId,
            route: { topicId: 'reclaim', contextId: 'room', resourceId },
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
