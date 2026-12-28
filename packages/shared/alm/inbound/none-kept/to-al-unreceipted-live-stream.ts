import { readALTargetGroupRef, type ALMessage } from '../../../al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '../../../al-contracts/al-frozen-multicast-audience.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../../../al-contracts/al-message-resource-limits.ts';
import { isALVolatileBestEffortPublication } from '../../../al-contracts/publication/is-al-volatile-best-effort-publication.ts';
import { resolveALDeliveryReceiptAlgo } from '../../delivery/resolve-al-delivery-receipt-algo.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';
import type { ALNoneKeptStreams } from './al-none-kept-streams.ts';

/**
 * The stream of a room's live value that asked for no receipt and names this page among its recipients. This page's
 * own value has none, nor has a sender or type whose id is too long to name: no report can name those, and one that did
 * would stop the others.
 */
export function toALUnreceiptedLiveStream(msg: ALMessage, selfPeerId: string): ALNoneKeptStreams.Stream | undefined {
    const groupRef = readALTargetGroupRef(msg);
    const frozen = resolveALFrozenMulticastAudience(msg.targets);
    if (
        msg.id.senderId === selfPeerId || groupRef === undefined || !isALVolatileBestEffortPublication(msg) ||
        resolveALDeliveryReceiptAlgo(msg) !== 'none' ||
        (frozen !== undefined && !frozen.recipientPeerIds.includes(selfPeerId)) ||
        Math.max(msg.id.senderId.length, msg.payload.typeId.length) > AL_MESSAGE_RESOURCE_LIMITS.routeIdCharacters
    ) {
        return undefined;
    }
    return {
        originPeerId: msg.id.senderId,
        channel: { groupRef, topicId: msg.route.topicId, typeId: msg.payload.typeId }
    };
}

/** An expired copy, unless the store still knew that its value or a newer one was kept. */
export function isALExpiredUnkeptCopy(admission: ALInboundMessageRuntime.Admission): boolean {
    return admission.kind === 'not-admitted' && admission.reason === 'expired' &&
        admission.dropReasonCode === undefined;
}
