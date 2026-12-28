import { isSameGroupRef } from '../api/api-type-utils.ts';
import { jsonEquals } from '../repository/state-utils.ts';
import type { ALMessage, ALTargets } from './al-contract.ts';

export interface ALFrozenMulticastAudience {
    readonly recipientPeerIds: readonly string[];
    readonly snapshotVersion: number;
}

export function resolveALFrozenMulticastAudience(
    targets: ALTargets | undefined
): ALFrozenMulticastAudience | undefined {
    if (
        targets?.mode !== 'multicast' || targets.recipientPeerIds === undefined || targets.snapshotVersion === undefined
    ) {
        return undefined;
    }
    return { recipientPeerIds: targets.recipientPeerIds, snapshotVersion: targets.snapshotVersion };
}

/**
 * Whether the origin marked its frozen room send granted (Q5): signed into the proof, so every page that judges or
 * re-sends the frame treats it as granted though its own snapshot does not grant the topic yet.
 */
export function isALMarkedGranted(targets: ALTargets | undefined): boolean {
    return targets?.mode === 'multicast' && targets.granted === true;
}

/** Whether a copy's frozen audience names `peerId`: the scope in which a recorded copy speaks for that peer's entry. */
export function isALFrozenMulticastRecipient(targets: ALTargets | undefined, peerId: string): boolean {
    return resolveALFrozenMulticastAudience(targets)?.recipientPeerIds.includes(peerId) === true;
}

export function toALFrozenMulticastMessage(message: ALMessage, audience: ALFrozenMulticastAudience): ALMessage {
    if (message.targets?.mode !== 'multicast') {
        return message;
    }
    return {
        ...message,
        targets: {
            ...message.targets,
            recipientPeerIds: audience.recipientPeerIds,
            snapshotVersion: audience.snapshotVersion
        }
    };
}

/**
 * A frozen message for the recipients still missing: its audience less those that confirmed. The proof signed the whole
 * audience, so the copy carries none. A message no copy of which may name fewer recipients stays as it is: an ordered
 * one, whose positions belong to its whole audience, and a granted one, which only its proof shows as granted.
 */
export function toALMissingRecipientsMessage(message: ALMessage, confirmedPeerIds: readonly string[]): ALMessage {
    const frozen = resolveALFrozenMulticastAudience(message.targets);
    if (frozen === undefined || message.ordering !== undefined || isALMarkedGranted(message.targets)) {
        return message;
    }
    const recipientPeerIds = frozen.recipientPeerIds.filter((peerId) => !confirmedPeerIds.includes(peerId));
    if (recipientPeerIds.length === 0 || recipientPeerIds.length === frozen.recipientPeerIds.length) {
        return message;
    }
    const { proof: _proof, ...unsigned } = message;
    return toALFrozenMulticastMessage(unsigned, { ...frozen, recipientPeerIds });
}

/**
 * The candidate as the original would compare to it. Freezing an unfrozen multicast's audience, with the granted mark
 * a granted publication's freeze adds, is the one change a planned or stored copy may add to its original, so that
 * change alone is removed; a copy that drops or changes a frozen audience still differs. A room broadcast, or a
 * principal broadcast naming its principal, is frozen as the multicast of its room, floors and narrowed audience less
 * its exclusions: a frozen copy of that room within the list, and outside the exclusions, compares as its original.
 */
export function toALFreezeComparableMessage(original: ALMessage, candidate: ALMessage): ALMessage {
    const frozen = resolveALFrozenMulticastAudience(candidate.targets);
    if (frozen === undefined || candidate.targets?.mode !== 'multicast') {
        return candidate;
    }
    if (original.targets?.mode === 'broadcast') {
        const freeze = { original: original.targets, frozenTargets: candidate.targets, frozen };
        return isALRoomBroadcastFrozenAs(freeze) ? { ...candidate, targets: original.targets } : candidate;
    }
    if (
        original.targets?.mode !== 'multicast' || original.targets.recipientPeerIds !== undefined ||
        original.targets.snapshotVersion !== undefined
    ) {
        return candidate;
    }
    const {
        recipientPeerIds: _recipientPeerIds,
        snapshotVersion: _snapshotVersion,
        granted: _granted,
        ...targets
    } = candidate.targets;
    return { ...candidate, targets };
}

/**
 * Whether a candidate is the frozen copy that replaces a row held before its room authority was observed: the plan
 * that first reads the room freezes an unfrozen row's audience, and the dispatch that first holds that authority signs
 * a receipted room send (D756), so the proof it adds to an unsigned row -- frozen there or frozen before -- is part of
 * that copy.
 */
export function isALFreezeOfMessage(original: ALMessage, candidate: ALMessage): boolean {
    if (resolveALFrozenMulticastAudience(candidate.targets) === undefined) {
        return false;
    }
    const comparable = toALFreezeSignedComparable(original, candidate);
    return resolveALFrozenMulticastAudience(original.targets) === undefined
        ? jsonEquals(original, toALFreezeComparableMessage(original, comparable))
        : comparable !== candidate && jsonEquals(original, comparable);
}

/** The candidate without the proof its dispatch added to an unsigned original; any other candidate as it is. */
function toALFreezeSignedComparable(original: ALMessage, candidate: ALMessage): ALMessage {
    if (original.proof !== undefined || candidate.proof === undefined) {
        return candidate;
    }
    const { proof: _proof, ...unsigned } = candidate;
    return unsigned;
}

/**
 * The sessions an admission stamps as a room message's delivery audience: every authorized session, narrowed to a
 * multicast's frozen recipients when it carries them. A frozen audience can narrow, never widen, whom the message is
 * delivered to. The WS server's receipt record is the one reader that may expect more: it keeps a frozen audience
 * verbatim, so a frozen recipient the authority no longer admits reads unconfirmed (S3c-i C11), unless the server
 * records it outside (B6). The origin stays in it when the authority admits it, as it does in an unfrozen audience;
 * every consumer already excludes the origin. A granted topic's authorized audience holds only its subscribed
 * sessions, so it may omit the origin and be empty: that audience reaches nobody and its receipt completes as admitted.
 * The WS server never hands the handling policy an empty member set for it, since an admitted multicast's member set
 * always names the server itself, and the policy reads an empty member set as unrestricted.
 */
export function resolveALAdmittedRoomAudience(
    message: ALMessage,
    authorizedPeerIds: readonly string[]
): readonly string[] {
    const frozen = resolveALFrozenMulticastAudience(message.targets);
    return frozen === undefined
        ? authorizedPeerIds
        : authorizedPeerIds.filter((peerId) =>
            peerId === message.id.senderId || frozen.recipientPeerIds.includes(peerId)
        );
}

/**
 * The frozen recipients, the origin aside, that the audience a route admitted leaves out, in frozen order: the ones
 * the server sends the message nothing. A message whose origin froze no audience leaves nobody out, since its route
 * alone decided its audience.
 */
export function resolveALFrozenRecipientsOutsideAudience(
    message: ALMessage,
    admittedAudience: readonly string[]
): readonly string[] {
    const frozen = resolveALFrozenMulticastAudience(message.targets);
    return frozen === undefined
        ? []
        : frozen.recipientPeerIds.filter((peerId) =>
            peerId !== message.id.senderId && !admittedAudience.includes(peerId)
        );
}

/** A room broadcast, or a principal broadcast naming its principal, and the multicast a candidate froze it as. */
interface ALRoomBroadcastFreeze {
    readonly original: Extract<ALTargets, { readonly mode: 'broadcast'; }>;
    readonly frozenTargets: Extract<ALTargets, { readonly mode: 'multicast'; }>;
    readonly frozen: ALFrozenMulticastAudience;
}

function isALRoomBroadcastFrozenAs({ original, frozenTargets, frozen }: ALRoomBroadcastFreeze): boolean {
    const freezable = original.scope === 'room' ||
        (original.scope === 'principal' && original.principalRef !== undefined);
    const listed = original.recipientPeerIds;
    return freezable && original.groupRef !== undefined &&
        isSameGroupRef(original.groupRef, frozenTargets.groupRef) &&
        original.minSnapshotVersion === frozenTargets.minSnapshotVersion &&
        original.rosterVersion === frozenTargets.rosterVersion &&
        frozen.recipientPeerIds.every((peerId) =>
            !original.exceptPeerIds?.includes(peerId) && (listed === undefined || listed.includes(peerId))
        );
}
