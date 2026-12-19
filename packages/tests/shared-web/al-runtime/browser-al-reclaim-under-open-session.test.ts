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
    toBrowserALRuntimeDbName
} from '@shared-web/browser/al-runtime/browser-al-runtime-identity.ts';
import { resolveBrowserSessionALInboundRuntimeStores } from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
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

// Evidence for C1 (plans/active/alm-tab-signal-upgrade.md, item 3): what an open session of this build sees today when a
// tab of a newer build reclaims its database under it. Nothing tells the page to reload.
it('today rejects the next durable send and the inbound readiness, and states nothing, when another build reclaims the database under an open session', async () => {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const scope = { applicationId: 'reclaim-under-open', workspaceId: crypto.randomUUID() };
    const dbName = toBrowserALRuntimeDbName(scope);
    const events: ALStorageEvent[] = [];
    const unhandled: string[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(String(reason));
    process.on('unhandledRejection', onUnhandled);
    onTestFinished(() => {
        process.off('unhandledRejection', onUnhandled);
    });
    const sessionId = crypto.randomUUID();
    const owner = await openRecoveryOwner({
        scope,
        sessionId,
        principalId: sessionId,
        faults: createScriptedTransportFaultPort(),
        beforeOpenDelayMs: 0,
        storage: (event) => events.push(event)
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
    const inboundStore = await resolveBrowserSessionALInboundRuntimeStores(sessionId).admissionStore.ready().then(
        (outcome) => JSON.stringify(outcome),
        toFailure
    );
    await owner.drain();
    await vi.advanceTimersByTimeAsync(5_000);

    const refusal = `ALStorageSchemaMismatchError: ALM storage "${dbName}" does not match its required schema: schema identity differs or is missing`;
    expect({ before, after, inboundStore, eventsAfterReclaim: events.slice(eventsBefore), unhandled }).toEqual({
        before: expect.objectContaining({ kind: 'admitted', durable: true }),
        after: refusal,
        inboundStore: refusal,
        eventsAfterReclaim: [],
        unhandled: []
    });
});

function toFailure(error: Error): string {
    return `${error.name}: ${error.message}`;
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
