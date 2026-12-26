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

/**
 * An RTC send is admitted while no neighbour's channel is open, and may reach nobody before it expires: the next
 * transport of the strategy carries the update too, and the update a peer gets twice is applied once.
 */
const RTC_WAITS_FOR_NEIGHBOUR_REASON = 'The RTC message waits for the channel of a first neighbour to open.';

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

async function readRallarCrdtTransportSendResult(
    transport: RallarCrdtTransportKind,
    handle: RallarMessageHandle
): Promise<RallarCrdtTransportSendResult> {
    const outcome = await handle.wait({
        until: AL_DELIVERY_ADMITTED_STATES,
        timeoutMs: BrowserRallarMessageSender.DEFAULT_MESSAGE_TTL_MS
    });
    const { evidence } = outcome.lifecycle;
    if (isALDeliveryAdmitted(outcome.lifecycle) && evidence.rtcHopAcceptance?.acceptedPeerIds.length === 0) {
        return { transport, status: 'failed', reason: RTC_WAITS_FOR_NEIGHBOUR_REASON };
    }
    return {
        transport,
        status: isALDeliveryAdmitted(outcome.lifecycle) ? 'sent' : 'failed',
        reason: evidence.reason,
        failure: evidence.failure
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
