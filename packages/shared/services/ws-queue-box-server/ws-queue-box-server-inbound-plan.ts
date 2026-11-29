import type { ALMessage } from '../../al-contracts/al-contract.ts';
import type { ALMessageHandlingPlan } from '../../al-contracts/al-policy.ts';
import { isALUnicastAddressedTo } from '../../al-contracts/is-al-unicast-addressed-to.ts';
import { isALLogicalReceiptMode } from '../../al-contracts/validate-al-ack-support.ts';
import type { ALInboundMessageRuntime } from '../../alm/inbound/al-inbound-message-runtime.ts';
import { AppTopics } from '../../api/api-config.ts';

export interface ToWsQueueBoxServerInboundPlanInput {
    readonly plan: ALMessageHandlingPlan;
    readonly message: ALMessage;
    readonly source: ALInboundMessageRuntime.Source;
    readonly serverPeerId: string;
    /** False when the service relays room-scoped messages and unicasts itself (`forwardsRoomScopedMessages`). */
    readonly routerOwnsRoomAndUnicastFanout: boolean;
}

/**
 * The WS server's own changes to the plan of a message its router hands on: one admitted to a room audience, and,
 * where the router owns the fan-out, a unicast that names no room. A unicast to another session, and a room broadcast
 * whose fixed list leaves the server out, is the router's to deliver: the server receives it locally and plans its own
 * ACK as for any message it receives. A `receiver` message addressed past the server withholds that ACK, because only
 * its audience can confirm it; a message addressed to the server itself keeps it and opens no aggregate.
 */
export function toWsQueueBoxServerInboundPlan(
    input: ToWsQueueBoxServerInboundPlanInput
): ALMessageHandlingPlan {
    const { source } = input;
    if (
        source.kind === 'ws-client' && input.message.route.topicId === AppTopics.rtcSignaling &&
        input.message.payload.typeId === AppTopics.rtcSignaling && input.plan.dropReason === undefined &&
        input.plan.effective.delivery.algo === 'best-effort'
    ) {
        return {
            ...input.plan,
            localDelivery: { ...input.plan.localDelivery, enabled: !input.plan.localDelivery.deferred },
            forwarding: { enabled: false, nextHopPeerIds: [], persist: false }
        };
    }
    if (!isHandedToRouter(input)) {
        return input.plan;
    }
    const plan = toRouterDeliveredPlan(input);
    const aggregated = isALLogicalReceiptMode(plan.ack.algo) &&
        !isALUnicastAddressedTo(input.message, input.serverPeerId);
    return aggregated
        ? { ...plan, ack: { enabled: false, algo: plan.ack.algo, deferred: false } }
        : plan;
}

/** A unicast to its own sender has no next hop and reaches nobody, so it is not handed on. */
function isHandedToRouter(input: ToWsQueueBoxServerInboundPlanInput): boolean {
    const { source, message } = input;
    return source.kind === 'ws-client' && (source.groupRecipientPeerIds !== undefined ||
        (input.routerOwnsRoomAndUnicastFanout && message.targets?.mode === 'unicast' &&
            message.targets.toPeerId !== source.peerId));
}

function toRouterDeliveredPlan(input: ToWsQueueBoxServerInboundPlanInput): ALMessageHandlingPlan {
    const { plan, message } = input;
    const routerDelivers = input.routerOwnsRoomAndUnicastFanout && isAddressedPastServer(message, input.serverPeerId) &&
        plan.dropReasonCode === undefined;
    return routerDelivers
        ? {
            ...plan,
            localDelivery: { ...plan.localDelivery, enabled: !plan.localDelivery.deferred },
            ack: {
                ...plan.ack,
                enabled: plan.ack.algo !== 'none' && plan.ack.toPeerId !== undefined
            }
        }
        : plan;
}

function isAddressedPastServer(message: ALMessage, serverPeerId: string): boolean {
    const targets = message.targets;
    switch (targets?.mode) {
        case 'unicast':
            return !isALUnicastAddressedTo(message, serverPeerId);
        case 'broadcast':
            return targets.recipientPeerIds !== undefined && !targets.recipientPeerIds.includes(serverPeerId);
        default:
            return false;
    }
}
