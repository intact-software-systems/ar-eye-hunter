import type { ALOrderingReportPayload } from '../../../al-contracts/al-control.ts';
import type { ALMessageRejection } from '../../../al-contracts/al-message-persistence-validation.ts';
import {
    toALOutboundSentPositionMutations,
    type ALOutboundAdmissionMutation
} from '../admission/al-outbound-admission-mutations.ts';
import type {
    ALOutboundMessageVersion,
    ALOutboundReportTrackPositions,
    ALOutboundVersionedClientRecord
} from '../admission/al-outbound-admission-store.ts';
import type { ALStoredOutboundMessage } from '../admission/al-outbound-admission-validation.ts';
import {
    computeALOutboundRoomSentFloorReport,
    toALOutboundRoomSentFloorExpiryMs
} from '../admission/sequencing/al-outbound-room-sent-floor.ts';

/** What one origin holds about the message an ordering report names, read in one session. */
export interface ALOutboundOrderingReportAdmissionSurface {
    readonly stored: ALStoredOutboundMessage | undefined;
    readonly clientRecord: ALOutboundVersionedClientRecord | undefined;
    readonly messageVersion: ALOutboundMessageVersion | undefined;
    /** The shared-head rows the report moves; undefined at a pair that shares no head, or for a sequence not held. */
    readonly trackPositions: ALOutboundReportTrackPositions | undefined;
}

export interface ALOutboundOrderingReportAdmissionRead extends ALOutboundOrderingReportAdmissionSurface {
    readonly report: ALOrderingReportPayload;
    readonly nowMs: number;
}

/** The rows a report's commit writes, and whether the commit fences the sender's version too. */
export interface ALOutboundOrderingReportCommit {
    readonly mutations: readonly ALOutboundAdmissionMutation[];
    readonly fencesSender: boolean;
}

/**
 * The shared-head rows a report's commit writes: each recipient the server sent the sequence, moved to it as a
 * recording admission moves its own and never back, and the room-wide floor no longer waiting on it, so the other
 * carrier pair reads those recipients at their rows and everybody else at their own. A dropped session, and one outside
 * the audience, keeps its position; a dropped one the recording carrier recorded at a handed-over sequence, and whose
 * hand-over stamped it as one that carrier cannot have reached, gets a dropped position at it, which that carrier reads
 * in place of its row there (slice 5b and its late-copy ruling, both 2026-12-19). The rows
 * live as long as the message the report names, the floor as long as its longest wait. A report that moves nothing
 * writes nothing.
 *
 * Only reports write the shared positions, as blind writes, so two reports of one track must never both commit over
 * one read of them (ruling 15). Every report that moves a position writes the floor under its guard: one whose
 * sequence the floor waits on changes it, and one whose sequence the floor dropped (`AL_OUTBOUND_MAX_PENDING_REPORT_SEQS`)
 * writes it back unchanged. A report that changes the floor needs no sender fence: every other report of the track,
 * and every WS-leg mint on it, writes that row too. Two reports whose sequences the floor both dropped change nothing
 * there, so such a report keeps the sender fence, which every mint moves as well.
 */
export function toALOutboundOrderingReportCommit(
    read: ALOutboundOrderingReportAdmissionRead
): ALOutboundOrderingReportCommit {
    const track = read.trackPositions;
    const expireAtTimestamp = read.stored?.reference.expiresAtMs;
    if (track === undefined || expireAtTimestamp === undefined) {
        return { mutations: [], fencesSender: true };
    }
    const { trackKey, seq } = track.positions;
    const observed = track.roomFloor;
    const reported = computeALOutboundRoomSentFloorReport(observed, seq);
    const positions = [
        ...toALOutboundSentPositionMutations(track.positions, expireAtTimestamp, 'ordering-head'),
        ...toALOutboundDroppedPositionMutations(track, expireAtTimestamp)
    ];
    const value = reported ?? (positions.length > 0 ? observed : undefined);
    return {
        mutations: [
            ...positions,
            ...(value === undefined ? [] : [
                {
                    kind: 'set-room-sent-floor',
                    trackKey,
                    observed,
                    value,
                    expireAtTimestamp: toALOutboundRoomSentFloorExpiryMs(value, expireAtTimestamp)
                } as const
            ])
        ],
        fencesSender: reported === undefined
    };
}

/**
 * A dropped position for each dropped audience member the reported sequence stated a lower prior for, unless a
 * repeat of the report already wrote it: the row is written once, so a repeat moves nothing. A member the recording
 * carrier's hand-over did not stamp as unreached gets none: a late copy of the sequence over that carrier must still be
 * delivered, so its next send states the member at the sequence.
 */
function toALOutboundDroppedPositionMutations(
    track: ALOutboundReportTrackPositions,
    expireAtTimestamp: number
): readonly ALOutboundAdmissionMutation[] {
    const { trackKey, seq } = track.positions;
    const { mayHoldPeerIds } = track.dropped;
    return Object.entries(track.dropped.statedPriorSeqByRecipient)
        .filter(([recipientPeerId, priorSeq]) =>
            priorSeq < seq && track.dropped.positions[recipientPeerId]?.has(seq) !== true &&
            mayHoldPeerIds !== undefined && !mayHoldPeerIds.includes(recipientPeerId)
        )
        .map(([recipientPeerId, priorSeq]) => ({
            kind: 'set-dropped-position',
            trackKey,
            recipientPeerId,
            seq,
            priorSeq,
            expireAtTimestamp
        }));
}

/**
 * Every reason this report may not move the origin's track: it names no message this origin sent, a sequence that
 * message does not hold, or a message past its deadline. A report for a message a terminal receipt already ended still
 * moves it: the report does not depend on any receipt phase. A valid report with nothing still to move is a repeat,
 * which its admission settles as a duplicate.
 */
export function validateALOutboundOrderingReportAdmission(
    read: ALOutboundOrderingReportAdmissionRead
): readonly ALMessageRejection[] {
    const { stored, report } = read;
    if (stored === undefined || stored.reference.senderId !== report.originPeerId) {
        return [refuseReport('AL ordering report names no retained outbound message of its origin')];
    }
    const issues: ALMessageRejection[] = [];
    if (stored.orderingSeq !== report.seq) {
        issues.push(refuseReport('AL ordering report names a sequence its message does not hold'));
    }
    if (stored.reference.expiresAtMs !== undefined && stored.reference.expiresAtMs <= read.nowMs) {
        issues.push(refuseReport('AL ordering report arrived after its message deadline'));
    }
    return issues;
}

function refuseReport(message: string): ALMessageRejection {
    return { code: 'unauthorized', message };
}
