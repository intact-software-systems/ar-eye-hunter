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
 * A repair never widens the audience its origin froze and signed: under a `hop` or `subtree` receipt a target is a hop,
 * which may be a pure relay asking a copy for its subtree (R-S2c-ii-9); every other repair, one that tracks no receipt
 * included, targets a frozen recipient. A message that carries no frozen audience keeps the room-membership check its
 * repair planning makes. A granted publication is repaired toward a recipient only if its origin froze it and its live
 * session's principal still holds `subscribe` in the responder's own snapshot (S3-R8), so a revoked subscriber gets no
 * copy. The receiver's own admission stays the backstop for a stale responder.
 */
export function computeRtcRepairTargetAdmission(
    input: RtcRepairTargetAdmissionInput
): Either<RtcRepairTargetRefusal, 'admitted'> {
    if (!input.granted) {
        return isHopReceipt(input.receiptMode) || input.frozenRecipientPeerIds === undefined ||
                isFrozenRecipient(input)
            ? Either.ofRight('admitted')
            : Either.ofLeft({ kind: 'outside-frozen-audience' });
    }
    const { snapshot } = input;
    if (snapshot === null || resolveRoomObservationDenial(snapshot.group, snapshot, input.nowEpochMs) !== undefined) {
        return Either.ofLeft({ kind: 'no-authority' });
    }
    if (isHopReceipt(input.receiptMode)) {
        return Either.ofRight('admitted');
    }
    if (!isFrozenRecipient(input)) {
        return Either.ofLeft({ kind: 'outside-frozen-audience' });
    }
    return computeGrantedSubscribeHolders(snapshot, input.topicId, input.nowEpochMs).has(input.targetPeerId)
        ? Either.ofRight('admitted')
        : Either.ofLeft({ kind: 'no-subscribe-grant' });
}

function isHopReceipt(receiptMode: ALAckAlgo): boolean {
    return receiptMode === 'hop' || receiptMode === 'subtree';
}

function isFrozenRecipient(input: RtcRepairTargetAdmissionInput): boolean {
    return input.frozenRecipientPeerIds?.includes(input.targetPeerId) === true;
}
