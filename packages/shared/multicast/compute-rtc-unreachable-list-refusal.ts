import { isALReceiptedListSend } from '../al-contracts/al-audience-narrowing.ts';
import type { ALMessage } from '../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../al-contracts/al-frozen-multicast-audience.ts';
import type { ALOutboundDispatchPlan } from '../alm/outbound/al-outbound-message-runtime.ts';
import type { ALOutboundTransportMessage } from '../alm/outbound/al-outbound-transport-message.ts';
import { Either } from '../resilience/Either.ts';
import { toUnfrozenRoomMessage } from './to-unfrozen-room-message.ts';

/**
 * A receipted room send whose stated list froze to nobody names no session its room admits: its receipt would expect
 * nobody and complete at once (D1433). It is judged at the freeze alone, so a list frozen while a session was there
 * keeps its audience. On a leg a fallback carrier can take instead (`fallbackLeg`) it is `no-route`, so that carrier
 * takes the list as its sender gave it and the server judges it from its live room, which this page's may lag; the detail names the page's own view and its version, so an application
 * can tell an old view from an empty list.
 */
export function computeRtcUnreachableListRefusal(
    msg: ALMessage,
    original: ALMessage,
    fallbackLeg: boolean
): Either<ALOutboundDispatchPlan<ALOutboundTransportMessage>, ALMessage> {
    const frozen = resolveALFrozenMulticastAudience(msg.targets);
    return !isALReceiptedListSend(original) || frozen?.recipientPeerIds.length !== 0
        ? Either.ofRight(msg)
        : Either.ofLeft({
            msg: toUnfrozenRoomMessage(msg, original),
            dropReason:
                `unauthorized: the list names no session in the room as this page sees it (snapshot version ${frozen.snapshotVersion})`,
            dropReasonCode: fallbackLeg ? 'no-route' : 'unreachable-list',
            lane: 'volatile',
            preparedMessages: []
        });
}
