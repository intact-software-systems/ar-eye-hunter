import type { ALOrderingReportPayload } from '../../../al-contracts/al-control.ts';
import type { ALMessageRejection } from '../../../al-contracts/al-message-persistence-validation.ts';
import {
    toALOutboundSentPositionMutations,
    type ALOutboundAdmissionMutation
} from '../admission/al-outbound-admission-mutations.ts';
import type {
    ALOutboundMessageVersion,
    ALOutboundSentPositions,
    ALOutboundVersionedClientRecord
} from '../admission/al-outbound-admission-store.ts';
import type { ALStoredOutboundMessage } from '../admission/al-outbound-admission-validation.ts';
import {
    computeALOutboundRoomSentFloorReport,
    toALOutboundRoomSentFloorExpiryMs,
    type ALOutboundRoomSentFloorRow
} from '../admission/sequencing/al-outbound-room-sent-floor.ts';
import {
    mayALOutboundSendsReach,
    type ALOutboundObservedMessageSends
} from '../admission/sequencing/to-al-outbound-priors-past-superseded.ts';

/**
 * The rows an ordering report answers: each recipient it says the server sent the sequence, in the namespace the
 * session's pairs share, as last sent on the reported message's track, and that track's room-wide sent position.
 */
export interface ALOutboundReportTrackPositions {
    readonly positions: ALOutboundSentPositions;
    readonly roomFloor: ALOutboundRoomSentFloorRow | undefined;
    /** Every recipient's own sent position of the recording carrier pair on the track; empty beside none. */
    readonly recordedPositions: Readonly<Record<string, number>>;
    /**
     * The origin record the reported copy stated: each recipient's last RTC-carried sequence below it, absent for
     * none; undefined for a copy no longer held or beside no recording carrier.
     */
    readonly originPriorSeqByRecipient: Readonly<Record<string, number>> | undefined;
    /**
     * The recording carrier pair's sends of the reported message, each with the recipients it serves and its status,
     * and whether that pair ended the message (D1108); undefined when that pair recorded nobody at the reported
     * sequence, or its row of the message is gone.
     */
    readonly recordedSends: ALOutboundObservedMessageSends | undefined;
}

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

/** The rows a report's commit writes, and whether the commit fences the sender's version too. */
export interface ALOutboundOrderingReportCommit {
    readonly mutations: readonly ALOutboundAdmissionMutation[];
    readonly fencesSender: boolean;
}

/**
 * The shared-head rows a report's commit writes: each recipient the server sent the sequence, moved to it as a
 * recording admission moves its own and never back, and the room-wide floor no longer waiting on it, so the other
 * carrier pair reads those recipients at their rows and everybody else at their own. A dropped session, and one outside
 * the audience, keeps its shared position; the recording carrier pair's own row of it is set back when no RTC send
 * reached it either (D1108, `toALOutboundRecordedSentPositionUnwinds`). The shared rows live as long as the message the report names, the floor as
 * long as its longest wait. A report that moves nothing writes nothing.
 *
 * Only reports write the shared positions, as blind writes, so two reports of one track must never both commit over
 * one read of them (D980). Every report that moves a position writes the floor under its guard: one whose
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
    const positions = toALOutboundSentPositionMutations(track.positions, expireAtTimestamp, 'ordering-head');
    const value = reported ?? (positions.length > 0 ? observed : undefined);
    return {
        mutations: [
            ...positions,
            ...toALOutboundRecordedSentPositionUnwinds(track, expireAtTimestamp),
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
 * A recipient neither the server nor any RTC send reached with a sequence the WS leg took over is owed nothing of it:
 * the recording carrier pair recorded it there at its own admission, so its row is set back to the sequence before it
 * the origin record of the reported copy names, `0` for none, and the pair's next send states that prior for as long
 * as the row lives, not only while the message does. An RTC send of the message that may have reached the recipient,
 * completed or in flight, or still waits to while the pair has not ended the message, keeps it at the sequence, since
 * the record never unwinds past a sequence transported to it (R7's latest-wins rule, kept by the ruling of 2026-12-12
 * under D1108): that recipient waits for the frame. A row that has since moved on is the pair's
 * own later send, and is left alone. A copy no longer held, or a pair row of it no longer read, sets nothing back.
 */
export function toALOutboundRecordedSentPositionUnwinds(
    track: ALOutboundReportTrackPositions,
    expireAtTimestamp: number
): readonly ALOutboundAdmissionMutation[] {
    const { trackKey, seq, priorSeqByRecipient: reached } = track.positions;
    const { originPriorSeqByRecipient: origin, recordedSends: sends } = track;
    if (origin === undefined || sends === undefined) {
        return [];
    }
    return Object.entries(track.recordedPositions)
        .filter(([recipientPeerId, recordedSeq]) =>
            recordedSeq === seq && !Object.hasOwn(reached, recipientPeerId) &&
            !mayALOutboundSendsReach(sends, recipientPeerId)
        )
        .map(([recipientPeerId]) => ({
            kind: 'unwind-recorded-sent-position',
            trackKey,
            recipientPeerId,
            observedSeq: seq,
            seq: origin[recipientPeerId] ?? 0,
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
