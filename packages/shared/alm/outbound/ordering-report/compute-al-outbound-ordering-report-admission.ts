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
import { computeALOutboundRoomSentFloorReport } from '../admission/sequencing/al-outbound-room-sent-floor.ts';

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

/** The sessions the server sent the reported sequence: its audience, less those it names dropped. */
export function toALOrderingReportReachedPeerIds(report: ALOrderingReportPayload): readonly string[] {
    return report.audiencePeerIds.filter((peerId) => !report.droppedPeerIds.includes(peerId));
}

/**
 * The shared-head rows a report's commit writes: each recipient the server sent the sequence, moved to it as a
 * recording admission moves its own and never back, and the room-wide floor no longer waiting on it, so the other
 * carrier pair reads those recipients at their rows and everybody else at their own. A dropped session, and one outside
 * the audience, keeps its position. The rows live as long as the message the report names.
 */
export function toALOutboundOrderingReportMutations(
    read: ALOutboundOrderingReportAdmissionRead
): readonly ALOutboundAdmissionMutation[] {
    const track = read.trackPositions;
    const expireAtTimestamp = read.stored?.reference.expiresAtMs;
    if (track === undefined || expireAtTimestamp === undefined) {
        return [];
    }
    const { trackKey, seq } = track.positions;
    const observed = track.roomFloor;
    const value = computeALOutboundRoomSentFloorReport(observed, seq);
    return [
        ...toALOutboundSentPositionMutations(track.positions, expireAtTimestamp, 'ordering-head'),
        ...(value === undefined
            ? []
            : [{ kind: 'set-room-sent-floor', trackKey, observed, value, expireAtTimestamp } as const])
    ];
}

/**
 * Every reason this report may not move the origin's track: it names no message this origin sent, a sequence that
 * message does not hold, a message past its deadline, or nothing still to move. A report for a message a terminal
 * receipt already ended still moves it: the report does not depend on any receipt phase.
 */
export function validateALOutboundOrderingReportAdmission(
    read: ALOutboundOrderingReportAdmissionRead,
    mutations: readonly ALOutboundAdmissionMutation[]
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
    if (issues.length === 0 && mutations.length === 0) {
        issues.push(refuseReport('AL ordering report moves no position of its track'));
    }
    return issues;
}

function refuseReport(message: string): ALMessageRejection {
    return { code: 'unauthorized', message };
}
