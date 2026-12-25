import { resolveBrowserWsClientALOutboundRuntimeStores } from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import { isUnansweredWebSocketTicketRequest } from '@shared-web/browser/auth/websocket-ticket-http-api.ts';
import type { BrowserOwnWsConnectionGeneration } from '@shared-web/browser/connection/browser-own-ws-connection-generation.ts';
import { reportBrowserConnectionCleanupFailure } from '@shared-web/browser/connection/close-browser-transport-resources.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import type { ALQosInputProvider } from '@shared/al-contracts/al-policy.ts';
import type { ALDeliverySettlementSink } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type {
    ALInboundRuntimeStores,
    ALVolatileInboundRuntimeStores
} from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import type { ALInboundRuntimeDiagnosticsSink } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import type { ALInboundOrderingSkip } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import type { ALSessionAppHandOvers } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import type { ALOrderedTrackRate } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type {
    ALCheckpointOutboundRuntimeStores,
    ALOutboundRuntimeDiagnosticsSink,
    ALVolatileOutboundRuntimeStores
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import type { ALDurableWorkOwnership } from '@shared/alm/work/al-durable-work-ownership.ts';
import type { ClientInfo } from '@shared/api/api-config.ts';
import { readSession } from '@shared/api/auth.ts';
import { Command } from '@shared/cache/Command.ts';
import { findGroupStateSnapshotByRef } from '@shared/repository/group-state-snapshots-repository.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import WsQueueBoxClientService, {
    createDefaultWsQueueBoxClientService,
    DEFAULT_WS_QUEUE_BOX_CLIENT_RECONNECT_OPTIONS
} from '@shared/services/ws-queue-box-client-service.ts';
import type { WebSocketSubmissionReadinessFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import type { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import {
    computeBrowserWsRoomSubmissionIneligibility,
    requiresBrowserWsRoomPresence
} from './compute-browser-ws-room-submission-ineligibility.ts';

export namespace CreateBrowserWebSocketQueueBox {
    export interface Input {
        readonly nowEpochMs: () => number;
        readonly workNowEpochMs: () => number;
        readonly qosProvider: ALQosInputProvider;
        readonly submissionReadinessFaultPort: WebSocketSubmissionReadinessFaultPort;
        readonly outboundSettlements: ALDeliverySettlementSink;
        readonly qboxEngine: InboxOutboxEngine;
        readonly socket: JsonWebSocketClient;
        readonly ownWsConnectionGeneration: Pick<BrowserOwnWsConnectionGeneration, 'readKnown'>;
        readonly clientData: ClientInfo;
        /** The WS server's peer id from `/api/config`; undefined when the server names none. */
        readonly serverPeerId: string | undefined;
        readonly inboundStores: ALInboundRuntimeStores;
        /** The session's inbound memory pair, the same one the RTC receiver holds. */
        readonly inboundVolatileStores: ALVolatileInboundRuntimeStores;
        /** The connect's volatile pair of the WS client, over the session's one memory backend. */
        readonly outboundVolatileStores: ALVolatileOutboundRuntimeStores<ALOutboundTransportMessage>;
        /** The session's ordered-track ledger, the same one the RTC overlay charges. */
        readonly orderedTrackRate: ALOrderedTrackRate;
        /** The connect's checkpoint pair of the WS client, which its `local-checkpoint` admissions go to. */
        readonly checkpointStores: ALCheckpointOutboundRuntimeStores<ALOutboundTransportMessage>;
        /** The connect's claim on its session's durable work, which only the durable lanes take. */
        readonly durableWorkOwnership: ALDurableWorkOwnership;
        readonly signal?: AbortSignal;
        readonly connectTimeoutMs: number;
        readonly newConnectionRequestId: (() => string) | undefined;
        readonly outboundDiagnostics?: ALOutboundRuntimeDiagnosticsSink;
        readonly inboundDiagnostics?: ALInboundRuntimeDiagnosticsSink;
        /** Absent, no recovery owner is told of a track this client can no longer order: a transport built without the messaging composition. */
        readonly onResyncRequired?: (resync: ALInboundResyncRequired) => void;
        /** Hears each range of a conversation this receiver skips. */
        readonly onOrderingSkip: (skip: ALInboundOrderingSkip) => void;
        /** Absent, this receiver's app was handed nothing, as far as its lanes can tell. */
        readonly appHandOvers?: ALSessionAppHandOvers;
    }
}

export async function createBrowserWebSocketQueueBox(
    input: CreateBrowserWebSocketQueueBox.Input
): Promise<WsQueueBoxClientService> {
    const wsQueueBox = createBrowserWebSocketQueueBoxService(input);
    try {
        await connectInitialSocket(wsQueueBox.socket, input);
    }
    catch (caught) {
        await wsQueueBox.close(1000, 'initial-connect-failed')
            .catch((failure) => reportBrowserConnectionCleanupFailure(toError(failure)));
        throw caught;
    }
    wsQueueBox
        .enableReconnect()
        .enableDefaultCallbacks();

    return wsQueueBox;
}

function createBrowserWebSocketQueueBoxService(
    input: CreateBrowserWebSocketQueueBox.Input
): WsQueueBoxClientService {
    const { clientData, socket } = input;
    const outboundStores = resolveBrowserWsClientALOutboundRuntimeStores(clientData.sessionId);
    return createDefaultWsQueueBoxClientService({
        nowEpochMs: input.nowEpochMs,
        workNowEpochMs: input.workNowEpochMs,
        readAuthenticatedPrincipalId: () => {
            const session = readSession();
            return session?.sessionId === clientData.sessionId && session.clientId === clientData.clientId
                ? session.clientId
                : undefined;
        },
        readSubmissionIneligibility: (message) => {
            if (!requiresBrowserWsRoomPresence(message)) {
                return undefined;
            }
            const ref = readALTargetGroupRef(message);
            return computeBrowserWsRoomSubmissionIneligibility({
                message,
                client: clientData,
                currentSession: readSession(),
                snapshot: ref ? findGroupStateSnapshotByRef(ref) : undefined,
                connectionGenerationId: input.ownWsConnectionGeneration.readKnown(),
                nowMs: input.nowEpochMs()
            });
        },
        qosProvider: input.qosProvider,
        queueEngine: input.qboxEngine,
        submissionReadinessFaultPort: input.submissionReadinessFaultPort,
        outbox: outboundStores.workQueue,
        socket,
        sessionId: clientData.sessionId,
        serverPeerId: input.serverPeerId,
        inboundStores: input.inboundStores,
        inboundVolatileStores: input.inboundVolatileStores,
        outboundStores,
        outboundVolatileStores: input.outboundVolatileStores,
        outboundCheckpointStores: input.checkpointStores,
        outboundOrderedTrackRate: input.orderedTrackRate,
        outboundDiagnostics: input.outboundDiagnostics,
        outboundSettlements: input.outboundSettlements,
        inboundDiagnostics: input.inboundDiagnostics,
        onResyncRequired: input.onResyncRequired,
        onOrderingSkip: input.onOrderingSkip,
        appHandOvers: input.appHandOvers,
        durableWorkOwnership: input.durableWorkOwnership,
        newConnectionRequestId: input.newConnectionRequestId,
        reconnect: {
            ...DEFAULT_WS_QUEUE_BOX_CLIENT_RECONNECT_OPTIONS,
            isUnanswered: isUnansweredWebSocketTicketRequest,
            canReconnect: () => readSession()?.sessionId === clientData.sessionId
        }
    });
}

async function connectInitialSocket(
    socket: JsonWebSocketClient,
    input: CreateBrowserWebSocketQueueBox.Input
): Promise<void> {
    const requestId = input.newConnectionRequestId?.();
    const connectTimeoutMs = input.connectTimeoutMs;
    if (connectTimeoutMs <= 0) {
        await socket.connect({
            requestId,
            signal: input.signal
        });
        return;
    }

    await new Command<void>(
        (signal) =>
            socket.connect({
                requestId,
                signal
            }),
        {
            signal: input.signal,
            timeoutMs: connectTimeoutMs,
            errorOnNull: false
        }
    ).run();
}
