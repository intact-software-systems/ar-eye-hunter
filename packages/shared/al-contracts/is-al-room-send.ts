import type { ALMessage } from './al-contract.ts';

/**
 * Whether a message is a room send: a room multicast, or a broadcast that names its room. RTC carries a room send only
 * with its origin's publisher proof and admits every other copy, a unicast included, only from the origin its channel
 * peer is, so each RTC copy is either proven or bound to its channel (S1, Q6). A copy that is room-scoped by its topic
 * alone, or a room broadcast naming no room, is no room send.
 */
export function isALRoomSend(message: ALMessage): boolean {
    const targets = message.targets;
    return targets?.mode === 'multicast' || (targets?.mode === 'broadcast' && targets.groupRef !== undefined);
}
