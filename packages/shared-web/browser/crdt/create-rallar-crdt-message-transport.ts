import type {
    RallarCrdtMessageTransport,
    RallarCrdtTransportKind,
    RallarCrdtTransportMessage,
    RallarCrdtTransportSendInput,
    RallarCrdtTransportSendResult
} from '@shared-web/browser/crdt/browser-crdt-transport.ts';
import { BrowserRallarMessageSender } from '@shared-web/browser/messages/browser-rallar-message-sender.ts';
import type { RallarMessage, RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarMessagesOperations } from '@shared-web/browser/messages/rallar-message-operations.ts';
import { AL_DELIVERY_ADMITTED_STATES, isALDeliveryAdmitted } from '@shared/alm/delivery/al-delivery-lifecycle.ts';

export function createRallarCrdtMessageTransport(
    messages: RallarMessagesOperations
): RallarCrdtMessageTransport {
    return {
        ws: {
            send: async <T>(input: RallarCrdtTransportSendInput<T>) =>
                await readRallarCrdtTransportSendResult('ws', await messages.ws.send<T>(input)),
            onMessage: <T>(
                selector: { readonly topicId?: string; readonly typeId?: string; },
                handler: (message: RallarCrdtTransportMessage<T>) => void | Promise<void>
            ) => messages.ws.onMessage<T>(selector, async (message) => {
                await handler(toRallarCrdtTransportMessage('ws', message));
            })
        },
        rtc: {
            send: async <T>(input: RallarCrdtTransportSendInput<T>) =>
                await readRallarCrdtTransportSendResult('rtc', await messages.rtc.send<T>(input)),
            onMessage: <T>(
                selector: { readonly topicId?: string; readonly typeId?: string; },
                handler: (message: RallarCrdtTransportMessage<T>) => void | Promise<void>
            ) => messages.rtc.onMessage<T>(selector, async (message) => {
                await handler(toRallarCrdtTransportMessage('rtc', message));
            })
        }
    };
}

/** Waits for the carrier's admission of one send, and states the typed failure of a send that ended without it. */
async function readRallarCrdtTransportSendResult(
    transport: RallarCrdtTransportKind,
    handle: RallarMessageHandle
): Promise<RallarCrdtTransportSendResult> {
    const outcome = await handle.wait({
        until: AL_DELIVERY_ADMITTED_STATES,
        timeoutMs: BrowserRallarMessageSender.DEFAULT_MESSAGE_TTL_MS
    });
    return {
        transport,
        status: isALDeliveryAdmitted(outcome.lifecycle) ? 'sent' : 'failed',
        reason: outcome.lifecycle.evidence.reason,
        failure: outcome.lifecycle.evidence.failure
    };
}

function toRallarCrdtTransportMessage<T>(
    transport: RallarCrdtTransportKind,
    message: RallarMessage<T>
): RallarCrdtTransportMessage<T> {
    return {
        payload: message.payload,
        topicId: message.topicId,
        typeId: message.typeId,
        transport
    };
}
