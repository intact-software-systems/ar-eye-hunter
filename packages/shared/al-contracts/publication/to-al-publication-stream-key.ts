import { fnv1a64 } from '../../queuebox/AppQueueIdentity.ts';
import type { ALMessage } from '../al-contract.ts';

/**
 * The application stream a live publication belongs to (D467). Every identity field joins the JSON tuple,
 * absent fields as `null`, so absent values and delimiter look-alikes never collide. The stage keys a
 * message before admission, when `recipientPeerIds` on a multicast is still the sender's own fixed list (A1);
 * the RTC origin writes the frozen audience and `snapshotVersion` only when it plans the message.
 *
 * The key is `live-stream-` and the tuple's 64-bit FNV-1a digest, at most 25 characters however wide the audience,
 * since a live envelope carries it as its `supersedenceKey` and the WS server holds every sender-chosen key to 128
 * characters. Latest-wins keys its rows by namespace, sender and key, so two keys collide only among one sender's own
 * live streams within the track TTL, with odds of about 3e-10 at 100,000 such streams.
 */
export function toALPublicationStreamKey(msg: ALMessage): string {
    const targets = msg.targets;
    const groupRef = targets !== undefined && 'groupRef' in targets ? targets.groupRef : undefined;
    const broadcast = targets?.mode === 'broadcast' ? targets : undefined;
    const recipientPeerIds = targets?.mode === 'unicast' ? undefined : targets?.recipientPeerIds;
    const principalRef = broadcast?.principalRef;
    const exceptPeerIds = broadcast?.exceptPeerIds;

    const identity = JSON.stringify([
        msg.id.senderId,
        targets?.mode ?? null,
        groupRef?.applicationId ?? null,
        groupRef?.workspaceId ?? null,
        groupRef?.groupId ?? null,
        broadcast?.scope ?? null,
        principalRef === undefined
            ? null
            : [principalRef.applicationId, principalRef.workspaceId, principalRef.principalId],
        targets?.mode === 'unicast' ? targets.toPeerId : null,
        recipientPeerIds === undefined ? null : [...recipientPeerIds].sort(),
        exceptPeerIds === undefined ? null : [...exceptPeerIds].sort(),
        msg.route.topicId,
        msg.route.contextId,
        msg.payload.typeId,
        msg.route.resourceId
    ]);

    return `live-stream-${fnv1a64(identity)}`;
}

/** A live channel is one lane: its topic and message type (D467). */
export function toALPublicationLaneKey(msg: ALMessage): string {
    return `${msg.route.topicId}/${msg.payload.typeId}`;
}

/**
 * A sender's stream: its sends of one topic and one message type, which is what a browser channel is. The type has no
 * length bound, so the key is the 64-bit FNV-1a digest of the pair's JSON, at most 13 characters; two streams that
 * collide share one key.
 */
export function toALSendStreamKey(msg: ALMessage): string {
    return fnv1a64(JSON.stringify([msg.route.topicId, msg.payload.typeId]));
}
