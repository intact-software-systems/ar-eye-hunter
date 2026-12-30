import { readALTargetGroupRef, type ALMessage } from '../../al-contracts/al-contract.ts';
import { isALMarkedGranted } from '../../al-contracts/al-frozen-multicast-audience.ts';
import { resolvePublicationKey } from '../../api/group-presence/resolve-publication-key.ts';
import { resolveGroupPublicationPermissions } from '../../api/group-publication/group-publication-grants.ts';
import type { GroupSnapshot } from '../../api/group-types.ts';
import { Either } from '../../resilience/Either.ts';
import { resolveRoomObservationDenial } from '../room-authority/rtc-room-snapshot-admission.ts';

export interface RtcPublicationAdmissionInput {
    readonly message: ALMessage;
    /**
     * Whether the receiving page classifies the frame's topic as granted. A frame is judged granted when it is, or when
     * its origin marked it granted: delivered only under the topic's grants, and only by a page whose snapshot is not
     * behind the frame's, which might not yet hold the grant.
     */
    readonly topicGranted: boolean;
    /** Whether the frame must carry its origin's proof (`isRtcPublisherProofRequired`); no other may carry one. */
    readonly proofRequired: boolean;
    /** The receiver's readable room snapshot: `null` when absent, or unrenewed for its cache's TTL. */
    readonly snapshot: GroupSnapshot | null;
    /** The receiving session's principal: the one field of the receiver the admission reads. */
    readonly selfPrincipalId: string;
    /** Whether the receiver's own verifier verified this message object's proof. */
    readonly signatureValid: boolean;
    /** Whether this tab's token for the message's room and topic is `active`. */
    readonly ownSubscriptionActive: boolean;
    /** Whether the frame's frozen audience names this session, so its origin counts it as a recipient. */
    readonly frozenRecipient: boolean;
    /** `RtcRoomSnapshotAdmission`'s: the sender's key and signature were judged at the admission. */
    readonly senderLeftSinceAdmission: boolean;
    readonly nowEpochMs: number;
}

export type RtcPublicationRefusalCode =
    | 'proof-not-required'
    | 'no-authority'
    | 'missing-proof'
    | 'unbound-target'
    | 'unknown-key'
    | 'authority-ahead'
    | 'invalid-signature'
    | 'no-publish-grant';

/** What a relay or receiver refuses: the code its drop reason carries, and nothing of the frame. */
export interface RtcPublicationRefusal {
    readonly code: RtcPublicationRefusalCode;
}

/**
 * `forward-not-subscribed`: a recipient the origin froze into the audience that may not subscribe, or holds no active
 * token, forwards and answers that it is not subscribed; `forward-only`: a session outside the audience only forwards.
 */
export interface RtcPublicationAdmitted {
    readonly delivery: 'deliver' | 'forward-only' | 'forward-not-subscribed';
}

/**
 * A frame that must carry its origin's proof, as a relay or receiver judges it against its own readable snapshot: it
 * forwards only an admitted frame. A granted publication -- on a topic the receiver grants, or one its origin marked
 * granted under its proof (Q5) -- is held while the receiver's snapshot is behind the one its origin froze it at
 * (S3-R4), then delivered only to a principal that may subscribe and holds an active token, from a sender that may
 * publish: a marked frame whose topic a snapshot as new as its freeze does not grant is refused `no-publish-grant`. An
 * ordinary room send, which needs no grant, is judged by its sender's key in the receiver's snapshot alone, however far
 * behind the freeze that snapshot is, and keeps the delivery its room plan gives it. A proof on a frame that needs none
 * is refused first, since no rule of a proof may read it; a frame naming no room is unbound next, since no snapshot of
 * a room can attest it.
 */
export function computeRtcPublicationAdmission(
    input: RtcPublicationAdmissionInput
): Either<RtcPublicationRefusal, RtcPublicationAdmitted> {
    const { message, snapshot } = input;
    if (!input.proofRequired) {
        return toRefusal('proof-not-required');
    }
    const roomRef = readALTargetGroupRef(message);
    if (roomRef === undefined) {
        return toRefusal('unbound-target');
    }
    if (snapshot === null || resolveRoomObservationDenial(roomRef, snapshot, input.nowEpochMs) !== undefined) {
        return toRefusal('no-authority');
    }
    const proof = message.proof;
    if (proof === undefined) {
        return toRefusal('missing-proof');
    }
    const targets = message.targets;
    if (targets?.mode !== 'multicast' || targets.snapshotVersion === undefined) {
        return toRefusal('unbound-target');
    }
    if (
        !input.senderLeftSinceAdmission &&
        resolvePublicationKey(snapshot, message.id.senderId, input.nowEpochMs)?.keyId !== proof.keyId
    ) {
        return toRefusal('unknown-key');
    }
    const granted = input.topicGranted || isALMarkedGranted(targets);
    if (granted && snapshot.group.snapshotVersion < targets.snapshotVersion) {
        return toRefusal('authority-ahead');
    }
    if (!input.senderLeftSinceAdmission && !input.signatureValid) {
        return toRefusal('invalid-signature');
    }
    return granted ? toPublicationDelivery(input, snapshot) : Either.ofRight({ delivery: 'deliver' });
}

/** After the proof and its key: the sender must hold publish, and the receiver delivers only what it may subscribe. */
function toPublicationDelivery(
    input: RtcPublicationAdmissionInput,
    snapshot: GroupSnapshot
): Either<RtcPublicationRefusal, RtcPublicationAdmitted> {
    const topicId = input.message.route.topicId;
    const senderPrincipalId = resolveSessionPrincipalId(snapshot, input.message.id.senderId);
    if (
        senderPrincipalId === undefined ||
        !resolveGroupPublicationPermissions(snapshot, senderPrincipalId, topicId).publish
    ) {
        return toRefusal('no-publish-grant');
    }
    const subscribed = resolveGroupPublicationPermissions(snapshot, input.selfPrincipalId, topicId).subscribe;
    if (subscribed && input.ownSubscriptionActive) {
        return Either.ofRight({ delivery: 'deliver' });
    }
    return Either.ofRight({ delivery: input.frozenRecipient ? 'forward-not-subscribed' : 'forward-only' });
}

function resolveSessionPrincipalId(snapshot: GroupSnapshot, sessionId: string): string | undefined {
    return snapshot.activeSessions.find((session) => session.sessionId === sessionId)?.principalId;
}

function toRefusal(code: RtcPublicationRefusalCode): Either<RtcPublicationRefusal, RtcPublicationAdmitted> {
    return Either.ofLeft({ code });
}
