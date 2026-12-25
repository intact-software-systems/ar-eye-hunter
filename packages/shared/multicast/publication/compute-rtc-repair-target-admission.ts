import type { ALAckAlgo } from '../../al-contracts/al-policy.ts';
import type { GroupSnapshot } from '../../api/group-types.ts';
import { Either } from '../../resilience/Either.ts';
import { resolveRoomObservationDenial } from '../room-authority/rtc-room-snapshot-admission.ts';
import { computeGrantedSubscribeHolders } from './compute-granted-subscribe-holders.ts';

export interface RtcRepairTargetAdmissionInput {
    /** Whether the message is repaired as a granted publication: its page grants the topic, or its origin marked it. */
    readonly granted: boolean;
    /** The responder's cached snapshot of the message's room; `null` when it holds none. */
    readonly snapshot: GroupSnapshot | null;
    /** The audience the origin froze and signed; absent when the message carries none. */
    readonly frozenRecipientPeerIds: readonly string[] | undefined;
    readonly targetPeerId: string;
    /**
     * The frozen recipients the repair's copy toward the target serves: those its hop's subtree holds, rooted away from
     * the responder over each layout in force (`toRtcServedRecipientPeerIds`); absent when the copy states none.
     */
    readonly servedRecipientPeerIds: readonly string[] | undefined;
    readonly topicId: string;
    /** The receipt the repair tracks; `none` when it tracks none. */
    readonly receiptMode: ALAckAlgo;
    readonly nowEpochMs: number;
}

/** Why a responder serves a repair to no copy for a target. */
export interface RtcRepairTargetRefusal {
    readonly kind: 'no-authority' | 'outside-frozen-audience' | 'no-subscribe-grant';
}

/**
 * A repair never widens the audience its origin froze and signed: it targets a frozen recipient, or under a `hop` or
 * `subtree` receipt a hop whose copy serves one, which may be a pure relay asking a copy for its subtree (R-S2c-ii-9).
 * A message that carries no frozen audience keeps the room-membership check its repair planning makes; a granted one is
 * refused unless the repair tracks a `hop` or `subtree` receipt. A granted publication is repaired only while the
 * responder's own snapshot holds its room's authority, and toward a recipient only while its live session's principal
 * still holds `subscribe` there (S3-R8), so a revoked subscriber gets no copy. The receiver's own admission stays the
 * backstop for a stale responder.
 */
export function computeRtcRepairTargetAdmission(
    input: RtcRepairTargetAdmissionInput
): Either<RtcRepairTargetRefusal, 'admitted'> {
    if (!input.granted) {
        return isInFrozenAudience(input)
            ? Either.ofRight('admitted')
            : Either.ofLeft({ kind: 'outside-frozen-audience' });
    }
    const { snapshot } = input;
    if (snapshot === null || !hasRoomAuthority(snapshot, input.nowEpochMs)) {
        return Either.ofLeft({ kind: 'no-authority' });
    }
    if (!isInFrozenAudience(input)) {
        return Either.ofLeft({ kind: 'outside-frozen-audience' });
    }
    return isHopReceipt(input.receiptMode) || isSubscribeHolder(snapshot, input)
        ? Either.ofRight('admitted')
        : Either.ofLeft({ kind: 'no-subscribe-grant' });
}

function hasRoomAuthority(snapshot: GroupSnapshot, nowEpochMs: number): boolean {
    return resolveRoomObservationDenial(snapshot.group, snapshot, nowEpochMs) === undefined;
}

function isInFrozenAudience(input: RtcRepairTargetAdmissionInput): boolean {
    const { frozenRecipientPeerIds, servedRecipientPeerIds } = input;
    if (frozenRecipientPeerIds === undefined) {
        return !input.granted || isHopReceipt(input.receiptMode);
    }
    return frozenRecipientPeerIds.includes(input.targetPeerId) ||
        (isHopReceipt(input.receiptMode) &&
            servedRecipientPeerIds?.some((peerId) => frozenRecipientPeerIds.includes(peerId)) === true);
}

function isSubscribeHolder(
    snapshot: GroupSnapshot,
    { topicId, targetPeerId, nowEpochMs }: RtcRepairTargetAdmissionInput
): boolean {
    return computeGrantedSubscribeHolders(snapshot, topicId, nowEpochMs).has(targetPeerId);
}

function isHopReceipt(receiptMode: ALAckAlgo): boolean {
    return receiptMode === 'hop' || receiptMode === 'subtree';
}
