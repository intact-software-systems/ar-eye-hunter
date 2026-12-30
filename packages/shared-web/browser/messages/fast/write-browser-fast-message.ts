import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { isALFastMessage } from '@shared/al-contracts/publication/is-al-fast-message.ts';
import type {
    ALDeliveryAdmissionVerdict,
    ALDeliverySettlementSink
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { resolveRallarServerWsFastRefusal } from '@shared/api/ws-topic-policy/resolve-rallar-server-ws-fast-refusal.ts';
import type { WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';

export interface BrowserFastDelivery {
    readonly context: ApiMiddleware;
    readonly carrier: ALDeliveryCarrier;
    readonly message: ALMessage;
}

/** Why the page does not send the message as a fast one; `undefined` for one it does, or that is not fast. */
export function resolveBrowserFastRefusal({ context, carrier, message }: BrowserFastDelivery): string | undefined {
    if (carrier === 'rtc' && isALFastMessage(message)) {
        return 'A fast message goes over WS: the server passes it on.';
    }
    const { wsTopicPolicy, webSocketQueueBox } = context.middleware;
    return resolveRallarServerWsFastRefusal(wsTopicPolicy, message, webSocketQueueBox.serverPeerId ?? '');
}

/**
 * The one attempt of a fast message, in the caller's turn: no outbox, retry or other carrier follows it, so its
 * settlements end the handle here (D1252).
 */
export function writeBrowserFastMessage(
    { context, carrier, message }: BrowserFastDelivery,
    sink: ALDeliverySettlementSink,
    refusal: ALDeliveryAdmissionVerdict | undefined
): void {
    const { msgId, traceId } = message.id;
    const verdict = refusal ?? writeToSocket(context.middleware.webSocketQueueBox, message);
    const leg = { msgId, traceId, carrier, atMs: context.serverTime.readWorkEpochMs() };
    sink({ ...leg, kind: 'admission', verdict, trackedReceiptAlgo: 'none' });
    if (verdict.kind === 'admitted') {
        const attemptId = `fast:${msgId}`;
        sink({ ...leg, kind: 'attempt-started', attemptId });
        sink({
            ...leg,
            kind: 'attempt-settled',
            attemptId,
            outcome: 'sent',
            submissionAttempted: true,
            detail: undefined,
            willRetry: false
        });
    }
    if (verdict.kind === 'unroutable') {
        sink({ ...leg, kind: 'attempts-exhausted', reason: verdict.reason, detail: verdict.detail });
    }
}

/** A socket that is behind takes no fast message: it would arrive late, behind everything the socket still holds. */
function writeToSocket(
    socket: Pick<WsQueueBoxClientService, 'sendLive'>,
    message: ALMessage
): ALDeliveryAdmissionVerdict {
    switch (socket.sendLive(message)) {
        case 'sent':
            return { kind: 'admitted', durable: false, queuedAttempts: 0 };
        case 'congested':
            return { kind: 'refused', reason: 'congested', detail: 'WS socket is backpressured.' };
        case 'socket-closed':
            return { kind: 'unroutable', reason: 'no-route', detail: 'WS socket is not open.' };
    }
}
