import { onTestFinished, vi } from 'vitest';

import { resolveBrowserALCheckpointStores } from '@shared-web/browser/al-runtime/browser-al-checkpoint-stores.ts';
import { toBrowserSessionALInboundRuntimeStoreId } from '@shared-web/browser/al-runtime/browser-al-runtime-identity.ts';
import {
    createBrowserALVolatileInboundRuntimeStores,
    createBrowserALVolatileOutboundStores,
    resolveBrowserSessionALInboundRuntimeStores
} from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import { toRallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import { createBrowserWebSocketQueueBox } from '@shared-web/browser/websocket/create-browser-web-socket-queue-box.ts';
import type { ALVolatileInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALOrderedTrackRate } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type { ALCheckpointOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { createPassThroughALStorageEventSink } from '@shared/alm/storage/al-storage-event.ts';
import type { ALVolatileSessionBudget } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { ALWAYS_OWNED_AL_DURABLE_WORK } from '@shared/alm/work/al-durable-work-ownership.ts';
import type { ClientInfo } from '@shared/api/api-config.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import type WsQueueBoxClientService from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { createDefaultOrderedTrackRate } from '../default-ordered-track-rate.ts';

const diagnosticsPorts = toRallarDiagnosticsPorts(undefined);

export const clientData: ClientInfo = {
    clientId: 'client-1',
    sessionId: 'session-1',
    isOnline: true
};

export interface OpenWsClientInput {
    /** Absent, a socket whose address is always at hand. */
    readonly socket?: JsonWebSocketClient;
    readonly nowEpochMs?: () => number;
    readonly workNowEpochMs?: () => number;
    readonly inboundVolatileStores?: ALVolatileInboundRuntimeStores;
    readonly budget: ALVolatileSessionBudget;
    readonly checkpointStores: ALCheckpointOutboundRuntimeStores<ALOutboundTransportMessage>;
    /** Absent, a ledger at the shipped figures. */
    readonly orderedTrackRate?: ALOrderedTrackRate;
    /** Absent, an engine that runs no pass of its own, so only a commit runs work. */
    readonly qboxEngine?: InboxOutboxEngine;
}

export async function openWsClient(input: OpenWsClientInput): Promise<WsQueueBoxClientService> {
    const socket = input.socket ?? new JsonWebSocketClient('ws://test', createPassThroughTransportFaultPort());
    onTestFinished(() => socket.close(1000, 'test-finished'));
    const qboxEngine = input.qboxEngine ?? new InboxOutboxEngine();
    onTestFinished(() => qboxEngine.stop());
    const initialized = createBrowserWebSocketQueueBox({
        onOrderingSkip: () => {},
        nowEpochMs: input.nowEpochMs ?? Date.now,
        workNowEpochMs: input.workNowEpochMs ?? input.nowEpochMs ?? Date.now,
        durableWorkOwnership: ALWAYS_OWNED_AL_DURABLE_WORK,
        qosProvider: {},
        submissionReadinessFaultPort: diagnosticsPorts.submissionReadinessFaultPort,
        outboundSettlements: () => {},
        newConnectionRequestId: undefined,
        qboxEngine,
        socket,
        ownWsConnectionGeneration: { readKnown: () => `ws-generation-${clientData.sessionId}` },
        clientData,
        serverPeerId: 'server',
        inboundStores: resolveBrowserSessionALInboundRuntimeStores(clientData.sessionId),
        inboundVolatileStores: input.inboundVolatileStores ?? createBrowserALVolatileInboundRuntimeStores(
            toBrowserSessionALInboundRuntimeStoreId(clientData.sessionId),
            input.budget,
            {
                storage: createPassThroughALStorageEventSink(),
                nowMs: input.nowEpochMs ?? Date.now,
                workNowMs: input.workNowEpochMs ?? input.nowEpochMs ?? Date.now
            }
        ),
        outboundVolatileStores: createBrowserALVolatileOutboundStores(clientData.sessionId, input.budget, {
            nowMs: input.nowEpochMs ?? Date.now,
            workNowMs: input.workNowEpochMs ?? input.nowEpochMs ?? Date.now
        }).wsClient,
        orderedTrackRate: input.orderedTrackRate ?? createDefaultOrderedTrackRate(),
        checkpointStores: input.checkpointStores,
        connectTimeoutMs: 0
    });
    await vi.advanceTimersByTimeAsync(0);
    readCreatedSocket().open();
    const service = await initialized;
    onTestFinished(() => service.close(1000, 'test-finished'));
    return service;
}

export function readCreatedSocket(): TestWebSocket {
    const socket = TestWebSocket.instances.at(-1);
    if (!socket) {
        throw new Error('Connecting the client must create a WebSocket');
    }
    return socket;
}

export function resolveWsClientCheckpointStores(): ALCheckpointOutboundRuntimeStores<ALOutboundTransportMessage> {
    return resolveBrowserALCheckpointStores(clientData.sessionId, ALWAYS_OWNED_AL_DURABLE_WORK).wsClient;
}
