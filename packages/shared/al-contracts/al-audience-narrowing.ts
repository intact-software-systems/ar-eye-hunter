import type { ALMessage, ALTargets } from './al-contract.ts';
import { resolveALRequestedAckAlgo } from './normalize-al-qos-policy.ts';

export type ALAudienceNarrowing =
    | Readonly<{ kind: 'principal'; principalId: string; }>
    | Readonly<{ kind: 'list'; recipientPeerIds: readonly string[]; }>
    | Readonly<{ kind: 'leader'; sessionId: string; }>;

export interface ALAudienceSession {
    readonly sessionId: string;
    readonly principalId: string;
}

/** A principal broadcast that names no principal narrows its room to no session. */
export function toALAudienceNarrowing(targets: ALTargets | undefined): ALAudienceNarrowing | undefined {
    if (targets?.mode !== 'broadcast') {
        return undefined;
    }
    if (targets.scope === 'principal') {
        return targets.principalRef === undefined
            ? { kind: 'list', recipientPeerIds: [] }
            : { kind: 'principal', principalId: targets.principalRef.principalId };
    }
    return targets.recipientPeerIds === undefined
        ? undefined
        : { kind: 'list', recipientPeerIds: targets.recipientPeerIds };
}

export function isALAudienceSession(session: ALAudienceSession, narrowing: ALAudienceNarrowing | undefined): boolean {
    switch (narrowing?.kind) {
        case undefined:
            return true;
        case 'principal':
            return session.principalId === narrowing.principalId;
        case 'list':
            return narrowing.recipientPeerIds.includes(session.sessionId);
        case 'leader':
            return session.sessionId === narrowing.sessionId;
    }
}

/**
 * A `group-leader` room send narrows the audience its sender names to the room's leader, the session its carrier
 * resolves from the room snapshot it admits with (D164). A room without one narrows to no session.
 */
export function toALLeaderNarrowing(
    message: Pick<ALMessage, 'delivery'>,
    leaderSessionId: string | undefined
): ALAudienceNarrowing | undefined {
    if (message.delivery?.ack !== 'group-leader') {
        return undefined;
    }
    return leaderSessionId === undefined
        ? { kind: 'list', recipientPeerIds: [] }
        : { kind: 'leader', sessionId: leaderSessionId };
}

/**
 * Whether a message is a room send that states the sessions it is for and asks them for a `receiver` receipt
 * (`all-logical-recipients` asks the same). Such a send is refused when its list leaves nobody who is in the room (D1433);
 * a whole room, a principal, or an audience an origin already froze may be empty. A receipt that a provider's default
 * adds is not read.
 */
export function isALReceiptedListSend(message: Pick<ALMessage, 'targets' | 'delivery' | 'qos'>): boolean {
    const targets = message.targets;
    return targets?.mode === 'broadcast' && targets.scope === 'room' && targets.recipientPeerIds !== undefined &&
        resolveALRequestedAckAlgo(message) === 'receiver';
}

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
