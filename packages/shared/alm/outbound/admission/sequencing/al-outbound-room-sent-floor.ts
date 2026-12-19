import { jsonEquals } from '../../../../repository/state-utils.ts';
import {
    decodeALAdmissionArray,
    decodeALAdmissionNumber,
    decodeALAdmissionRecord
} from '../../../al-admission-value-validation.ts';
import type { ALOutboundAdmissionMutation } from '../al-outbound-admission-mutations.ts';

/**
 * One sequence a WS leg of the session sent the track to an audience it did not record, whose ordering report has
 * not landed: any recipient may hold it until the report names whom the server sent it. It counts until the message
 * it names expires, after which the server sends it nobody (a lost report is a stated limit).
 */
export interface ALOutboundPendingReportSeq {
    readonly seq: number;
    readonly expiresAtMs: number;
}

/** The track's sequences whose ordering report is pending, ascending. */
export interface ALOutboundRoomSentFloorRow {
    readonly pendingReportSeqs: readonly ALOutboundPendingReportSeq[];
}

/** A commit's move of the room-wide floor: the floor its read found, written only while the row still holds it. */
export interface ALOutboundRoomSentFloorChange {
    readonly observed: ALOutboundRoomSentFloorRow | undefined;
    readonly value: ALOutboundRoomSentFloorRow;
}

/**
 * How many reports a track's floor waits on at once; past it, the lowest sequence's wait goes. The priors read only the
 * highest live sequence, so a dropped wait changes nothing they read while any kept one is live. Once every kept wait
 * has been reported or has expired while the dropped sequence's report is still out, the priors read each recipient's
 * recorded position: a recipient that sequence reached over WS, still in flight, may then take the next RTC send first
 * and drop the late copy as stale.
 */
export const AL_OUTBOUND_MAX_PENDING_REPORT_SEQS = 64;

/**
 * How long the RTC pair's own sequenced room send waits for the floor's pending reports before its admission stamps
 * the floor (ruling 3). A report lands about when the WS copy reaches its recipients, so the wait costs little; past
 * it, a recipient the pending send left out holds for at most D713's bound.
 */
export const AL_ORDERING_REPORT_WAIT_MS = 1_000;

export function decodeALOutboundRoomSentFloorRow(value: unknown): ALOutboundRoomSentFloorRow {
    const record = decodeALAdmissionRecord(value, ['pendingReportSeqs']);
    const pendingReportSeqs = decodeALAdmissionArray(record.pendingReportSeqs, decodeALOutboundPendingReportSeq);
    if (
        pendingReportSeqs.length > AL_OUTBOUND_MAX_PENDING_REPORT_SEQS ||
        pendingReportSeqs.some(({ seq }, index) => seq <= (pendingReportSeqs[index - 1]?.seq ?? 0))
    ) {
        throw new TypeError('Stored outbound pending report sequences are invalid');
    }
    return { pendingReportSeqs };
}

/**
 * The floor after a send that records none of its recipients takes `seq`: it waits for that send's report. A hand-over
 * puts its sequence on the floor twice, at the RTC end and at the WS leg's admission, so a sequence the floor already
 * waits on keeps its one wait.
 */
export function computeALOutboundRoomSentFloorMint(
    observed: ALOutboundRoomSentFloorRow | undefined,
    pending: ALOutboundPendingReportSeq,
    nowMs: number
): ALOutboundRoomSentFloorRow {
    const live = toALOutboundLivePendingReportSeqs(observed, nowMs);
    const pendingReportSeqs = live.some(({ seq }) => seq === pending.seq)
        ? live
        : [...live, pending].toSorted((left, right) => left.seq - right.seq);
    return { pendingReportSeqs: pendingReportSeqs.slice(-AL_OUTBOUND_MAX_PENDING_REPORT_SEQS) };
}

/** A handed-over sequence of one track, as the recording carrier's sent row holds it, and the floor its end read. */
export interface ALOutboundHandOverRoomFloor {
    readonly trackKey: string;
    readonly seq: number;
    readonly observed: ALOutboundRoomSentFloorRow | undefined;
}

/**
 * The recording carrier's end of a hand-over puts its sequence on the floor, so every later send of the track waits
 * for the WS leg's report from the moment the carrier stops owning it, not only from the WS leg's admission (T1 slice
 * 5b). The wait lasts until the message expires; the WS leg's admission finds it there and adds nothing.
 */
export function toALOutboundHandOverFloorMutation(
    floor: ALOutboundHandOverRoomFloor,
    expiresAtMs: number,
    nowMs: number
): ALOutboundAdmissionMutation {
    const value = computeALOutboundRoomSentFloorMint(floor.observed, { seq: floor.seq, expiresAtMs }, nowMs);
    return {
        kind: 'set-room-sent-floor',
        trackKey: floor.trackKey,
        observed: floor.observed,
        value,
        expireAtTimestamp: toALOutboundRoomSentFloorExpiryMs(value, expiresAtMs)
    };
}

/** The floor once the report of `seq` landed; undefined when the floor does not wait on it. */
export function computeALOutboundRoomSentFloorReport(
    observed: ALOutboundRoomSentFloorRow | undefined,
    seq: number
): ALOutboundRoomSentFloorRow | undefined {
    return observed?.pendingReportSeqs.some((pending) => pending.seq === seq) === true
        ? { pendingReportSeqs: observed.pendingReportSeqs.filter((pending) => pending.seq !== seq) }
        : undefined;
}

/** The floor's waits whose message has not expired, ascending. */
export function toALOutboundLivePendingReportSeqs(
    row: ALOutboundRoomSentFloorRow | undefined,
    nowMs: number
): readonly ALOutboundPendingReportSeq[] {
    return (row?.pendingReportSeqs ?? []).filter((pending) => pending.expiresAtMs > nowMs);
}

/** The highest live sequence any recipient may hold that no report has named, `0` for none. */
export function toALOutboundUnknownAudienceSeq(row: ALOutboundRoomSentFloorRow | undefined, nowMs: number): number {
    return toALOutboundLivePendingReportSeqs(row, nowMs).at(-1)?.seq ?? 0;
}

/** The row lives as long as its longest wait, and no shorter than the write that moved it. */
export function toALOutboundRoomSentFloorExpiryMs(row: ALOutboundRoomSentFloorRow, writeExpiryMs: number): number {
    return Math.max(writeExpiryMs, ...row.pendingReportSeqs.map((pending) => pending.expiresAtMs));
}

/**
 * Which of a commit's rows the room floor fences instead of the sender version (ruling 15): an ordering report's shared
 * sent position or dropped position, or the floor itself, on a track whose floor the same commit changes under its
 * guard. Every other writer of that track's shared positions writes the floor too, so it conflicts with the commit there.
 */
export function toALOutboundRoomSentFloorFencedRows(
    mutations: readonly ALOutboundAdmissionMutation[]
): (mutation: ALOutboundAdmissionMutation) => boolean {
    const changedTrackKeys = new Set(
        mutations.flatMap((mutation) =>
            mutation.kind === 'set-room-sent-floor' && !jsonEquals(mutation.observed, mutation.value)
                ? [mutation.trackKey]
                : []
        )
    );
    return (mutation) =>
        (mutation.kind === 'set-room-sent-floor' || mutation.kind === 'set-dropped-position' ||
            (mutation.kind === 'set-sent-position' && mutation.namespace === 'ordering-head')) &&
        changedTrackKeys.has(mutation.trackKey);
}

function decodeALOutboundPendingReportSeq(value: unknown): ALOutboundPendingReportSeq {
    const record = decodeALAdmissionRecord(value, ['seq', 'expiresAtMs']);
    return { seq: decodeALAdmissionNumber(record.seq), expiresAtMs: decodeALAdmissionNumber(record.expiresAtMs) };
}
