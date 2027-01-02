import {
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { resolveBrowserALCheckpointStores } from '@shared-web/browser/al-runtime/browser-al-checkpoint-stores.ts';
import { toBrowserSessionALInboundRuntimeStoreId } from '@shared-web/browser/al-runtime/browser-al-runtime-identity.ts';
import {
    configureBrowserALRuntimeStores,
    createBrowserALVolatileInboundRuntimeStores,
    createBrowserALVolatileOutboundStores,
    resolveBrowserSessionALInboundRuntimeStores
} from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import { defaultStateScope } from '@shared-web/browser/api/state-http-path.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { createBrowserWebSocketQueueBox } from '@shared-web/browser/websocket/create-browser-web-socket-queue-box.ts';
import { newALMulticastMessage, newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { createPassThroughALStorageEventSink } from '@shared/alm/storage/al-storage-event.ts';
import { ALWAYS_OWNED_AL_DURABLE_WORK } from '@shared/alm/work/al-durable-work-ownership.ts';
import * as auth from '@shared/api/auth.ts';
import { configureGroupStateSnapshotRepository, setGroupStateSnapshot } from '@shared/repository/group-state-snapshots-repository.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { createScriptedTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import '../../setup-browser-indexeddb.ts';
import { decodeSentALMessage } from '../../shared/al-contracts/wire-form/decode-sent-al-message.ts';
import { captureOutboundWorkRunnable } from '../../shared/alm/outbound-runtime-test-fixture.ts';
import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { createGroupSnapshotFixture } from '../authoritative-group-fixtures.ts';
import { createDefaultOrderedTrackRate } from '../default-ordered-track-rate.ts';
import { createDefaultVolatileSessionBudget } from '../default-volatile-session-budget.ts';

describe('WS retained-work faults', () => {
    beforeEach(() => {
        // fake-indexeddb completes on `setImmediate`, so it stays real, as in `ws-durable-owner-recovery.test.ts`.
        vi.useFakeTimers({
            toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
        });
        vi.stubGlobal('WebSocket', TestWebSocket);
    });
    beforeEach(() => {
        onTestFinished(() => {
            vi.clearAllTimers();
            vi.useRealTimers();
            vi.restoreAllMocks();
            vi.unstubAllGlobals();
            TestWebSocket.instances.length = 0;
        });
    });

    it('supersedes held latest-wins work through the real QoS normalizer and submits only its replacement', async () => {
        const sessionId = crypto.randomUUID();
        configureBrowserALRuntimeStores(sessionId, { scope: defaultStateScope(), diagnosticsPorts: toRallarDiagnosticsPorts(undefined) });
        const faults = createScriptedTransportFaultPort();
        const fault = {
            faultId: 'hold',
            carrier: 'ws',
            action: 'not-ready',
            remaining: 'until-cleared',
            match: { typeId: 'alm.lifecycle', msgId: undefined, controlType: undefined }
        } as const;
        faults.inject(fault);
        const socket = new JsonWebSocketClient('ws://test', faults);
        const engine = new InboxOutboxEngine();
        const drain = captureOutboundWorkRunnable(engine);
        const registry = new BrowserRallarDeliveryRegistry({
            timers: createDefaultTimers(),
            nowMs: Date.now,
            maxEntries: 10,
            retainTerminalMs: 60_000,
            cancel: () => {}
        });
        const connecting = createBrowserWebSocketQueueBox({
            onOrderingSkip: () => {},
            nowEpochMs: Date.now,
            workNowEpochMs: Date.now,
            durableWorkOwnership: ALWAYS_OWNED_AL_DURABLE_WORK,
            qosProvider: {},
            submissionReadinessFaultPort: faults,
            outboundSettlements: (event) => registry.record(event),
            newConnectionRequestId: undefined,
            qboxEngine: engine,
            socket,
            ownWsConnectionGeneration: { readKnown: () => `ws-generation-${sessionId}` },
            clientData: { clientId: sessionId, sessionId, isOnline: true },
            serverPeerId: 'server',
            inboundStores: resolveBrowserSessionALInboundRuntimeStores(sessionId),
            inboundVolatileStores: createBrowserALVolatileInboundRuntimeStores(
                toBrowserSessionALInboundRuntimeStoreId(sessionId),
                createDefaultVolatileSessionBudget(),
                { storage: createPassThroughALStorageEventSink(), nowMs: Date.now, workNowMs: Date.now }
            ),
            outboundVolatileStores:
                createBrowserALVolatileOutboundStores(sessionId, createDefaultVolatileSessionBudget(), { nowMs: Date.now, workNowMs: Date.now }).wsClient,
            orderedTrackRate: createDefaultOrderedTrackRate(),
            checkpointStores: resolveBrowserALCheckpointStores(sessionId, ALWAYS_OWNED_AL_DURABLE_WORK).wsClient,
            connectTimeoutMs: 0
        });
        await vi.advanceTimersByTimeAsync(0);
        const native = TestWebSocket.instances.at(-1);
        if (!native) {
            throw new Error('Connecting must create a native socket');
        }
        native.open();
        const service = await connecting;
        onTestFinished(async () => {
            const outcomes = await Promise.allSettled([service.close(), engine.stop()]);
            const failure = outcomes.find((outcome) => outcome.status === 'rejected');
            if (failure?.status === 'rejected') {
                throw failure.reason;
            }
        });
        const room = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
        // This fixture owns the auth-storage port; room authority is the real readable repository.
        vi.spyOn(auth, 'readSession').mockReturnValue({
            clientId: sessionId,
            sessionId,
            username: 'sender',
            accessToken: 'test-only',
            expiresAtEpochMs: Date.now() + 60_000
        });
        configureGroupStateSnapshotRepository({ ttlMs: 60_000 });
        const snapshot = createGroupSnapshotFixture({ ...room, sessionIds: [sessionId] });
        setGroupStateSnapshot({
            ...snapshot,
            activeSessions: snapshot.activeSessions.map((session) => ({ ...session, expiresAtEpochMs: Date.now() + 60_000 }))
        });
        const original = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: sessionId,
            route: { topicId: 'room.lifecycle', contextId: 'room', resourceId: 'old' },
            groupRef: room,
            typeId: 'alm.lifecycle',
            resource: {
                marker: 'delivery-lifecycle',
                specimen: 'supersedence',
                carrier: 'ws',
                revision: 'old'
            },
            options: {
                ack: 'receiver',
                reliability: 'at-least-once',
                seq: 1,
                qos: { supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'alm.lifecycle.supersedence' } } }
            }
        });
        const replacement = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: sessionId,
            route: { topicId: 'room.lifecycle', contextId: 'room', resourceId: 'new' },
            groupRef: room,
            typeId: 'alm.lifecycle',
            resource: {
                marker: 'delivery-lifecycle',
                specimen: 'supersedence',
                carrier: 'ws',
                revision: 'replacement'
            },
            options: {
                ack: 'receiver',
                reliability: 'at-least-once',
                seq: 2,
                qos: { supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'alm.lifecycle.supersedence' } } }
            }
        });
        const oldHandle = registry.open({ message: original, carrier: 'ws', readDeadlineEpochMs: Date.now });
        await service.enqueueOutboxIfAbsent(original);
        await drain();
        expect(native.sent).toEqual([]);
        registry.open({ message: replacement, carrier: 'ws', readDeadlineEpochMs: Date.now });
        await service.enqueueOutboxIfAbsent(replacement);
        await vi.advanceTimersByTimeAsync(100);
        await drain();
        expect(oldHandle.lifecycle().state).toBe('superseded');
        faults.inject({ ...fault, remaining: 0 });
        await vi.advanceTimersByTimeAsync(100);
        await drain();
        expect(native.sent.map((frame) => decodeSentALMessage(frame).id.msgId)).toEqual([replacement.id.msgId]);
    });

    it('holds original durable work before every callback and releases it exactly once without retry charges', async () => {
        const sessionId = crypto.randomUUID();
        // Its own database: the outbox read below must see this session's work only, not an earlier test's durable rows.
        configureBrowserALRuntimeStores(sessionId, {
            scope: { ...defaultStateScope(), workspaceId: sessionId },
            diagnosticsPorts: toRallarDiagnosticsPorts(undefined)
        });
        const faults = createScriptedTransportFaultPort();
        const fault = {
            faultId: 'hold-original',
            carrier: 'ws',
            action: 'not-ready',
            remaining: 'until-cleared',
            match: { typeId: 'held.message', msgId: undefined, controlType: undefined }
        } as const;
        faults.inject(fault);
        const socket = new JsonWebSocketClient('ws://test', faults);
        const engine = new InboxOutboxEngine();
        const drain = captureOutboundWorkRunnable(engine);
        const settlements: ALDeliverySettlement[] = [];
        const connecting = createBrowserWebSocketQueueBox({
            onOrderingSkip: () => {},
            nowEpochMs: Date.now,
            workNowEpochMs: Date.now,
            durableWorkOwnership: ALWAYS_OWNED_AL_DURABLE_WORK,
            qosProvider: {},
            submissionReadinessFaultPort: faults,
            outboundSettlements: (settlement) => settlements.push(settlement),
            newConnectionRequestId: undefined,
            qboxEngine: engine,
            socket,
            ownWsConnectionGeneration: { readKnown: () => `ws-generation-${sessionId}` },
            clientData: { clientId: sessionId, sessionId, isOnline: true },
            serverPeerId: 'server',
            inboundStores: resolveBrowserSessionALInboundRuntimeStores(sessionId),
            inboundVolatileStores: createBrowserALVolatileInboundRuntimeStores(
                toBrowserSessionALInboundRuntimeStoreId(sessionId),
                createDefaultVolatileSessionBudget(),
                { storage: createPassThroughALStorageEventSink(), nowMs: Date.now, workNowMs: Date.now }
            ),
            outboundVolatileStores:
                createBrowserALVolatileOutboundStores(sessionId, createDefaultVolatileSessionBudget(), { nowMs: Date.now, workNowMs: Date.now }).wsClient,
            orderedTrackRate: createDefaultOrderedTrackRate(),
            checkpointStores: resolveBrowserALCheckpointStores(sessionId, ALWAYS_OWNED_AL_DURABLE_WORK).wsClient,
            connectTimeoutMs: 0
        });
        await vi.advanceTimersByTimeAsync(0);
        const native = TestWebSocket.instances.at(-1);
        if (!native) {
            throw new Error('Connecting must create a native socket');
        }
        native.open();
        const service = await connecting;
        onTestFinished(async () => {
            const outcomes = await Promise.allSettled([service.close(), engine.stop()]);
            const failure = outcomes.find((outcome) => outcome.status === 'rejected');
            if (failure?.status === 'rejected') {
                throw failure.reason;
            }
        });
        const callbackMessages: string[] = [];
        service.onOutboxMessageDo('observer', {
            onMessage: async (entry) => {
                callbackMessages.push(decodePersistedALMessage(entry.resource).id.msgId);
            }
        });
        const message = {
            ...newALUnicastMessage({
                createdAtEpochMs: Date.now(),
                senderId: sessionId,
                route: { topicId: 'held', contextId: 'room', resourceId: 'original' },
                toPeerId: 'receiver',
                typeId: 'held.message',
                resource: { original: true },
                options: {
                    ttlMs: 60_000
                }
            }),
            delivery: { reliability: 'at-least-once', ack: 'receiver' },
            // A WS unicast refuses `receiver` (D42): the addressee's ACK counts as the hop's. The retained
            // row this test holds is IndexedDB work, which only a durable opt-in writes (S3a).
            qos: { ack: { algo: 'hop' }, durability: { algo: 'local-outbox' } }
        } as const;
        expect((await service.enqueueOutboxIfAbsent(message)).verdict.kind).toBe('admitted');
        await drain();
        await vi.advanceTimersByTimeAsync(100);
        await drain();
        expect(native.sent).toEqual([]);
        expect(callbackMessages).toEqual([]);
        expect(settlements.filter((event) => event.kind === 'attempt-settled')).toEqual([
            expect.objectContaining({ outcome: 'not-ready', submissionAttempted: false, willRetry: true }),
            expect.objectContaining({ outcome: 'not-ready', submissionAttempted: false, willRetry: true })
        ]);
        const retained = await Promise.all((await service.outbox.getAllKeys()).map((key) => service.outbox.getItem(key)));
        expect(retained.length).toBeGreaterThan(0);
        expect(retained.some((entry) => entry !== undefined && entry.dequeueAudit.attempts > 0)).toBe(false);
        faults.inject({ ...fault, remaining: 0 });
        await vi.advanceTimersByTimeAsync(100);
        await drain();
        await drain();
        expect(native.sent.map((frame) => decodeSentALMessage(frame).id.msgId)).toEqual([message.id.msgId]);
        expect(callbackMessages).toEqual([message.id.msgId]);
    });
});
