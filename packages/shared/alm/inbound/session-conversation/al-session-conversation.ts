import type { ALOrderingTrackSnapshot, ALSeqRange } from '../../../al-contracts/al-runtime.ts';
import { decodeALAdmissionSeqRanges } from '../../al-admission-value-validation.ts';
import type { ALOrderingObserver } from '../admission/resolve-al-ordering-observer-role.ts';

/**
 * A session's record of one conversation: its position and held copies, as the WS server's snapshot holds them, and the
 * gaps still open above the position, lowest first. A gap lists only sequences a record said were sent to this session,
 * so what was sent to others is never asked for, however later arrivals split or fill it. It is stored where the WS
 * server stores its snapshot; a session reads a row without gaps, which the version before wrote, as no record.
 */
export interface ALSessionConversation extends ALOrderingTrackSnapshot {
    readonly gaps: readonly ALSeqRange[];
}

/** Whether a stored position, decoded or raw, is a session's conversation: it lists its gaps. */
export function isALSessionConversation(snapshot: object | undefined): snapshot is ALSessionConversation {
    return snapshot !== undefined && 'gaps' in snapshot;
}

/**
 * A session's track as its record: a position no gap was stored beside has none open. Only the held entry and the
 * witness read a stored row through this; the planner reads a row without gaps as no record
 * (`toALObservedOrderingSnapshot`). The held entry must not: a held start the version before armed would end nothing,
 * and its held copy would be lost. Task 2 removes the held entry.
 */
export function toALSessionConversation(snapshot: ALOrderingTrackSnapshot): ALSessionConversation {
    return isALSessionConversation(snapshot) ? snapshot : { ...snapshot, gaps: [] };
}

/**
 * The track as the observer reads it from the store: a session holds only its conversation's record, so a position the
 * version before stored without gaps is no record, and the conversation starts anew.
 */
export function toALObservedOrderingSnapshot(
    snapshot: ALOrderingTrackSnapshot | undefined,
    observer: ALOrderingObserver
): ALOrderingTrackSnapshot | undefined {
    return observer === 'addressed' && !isALSessionConversation(snapshot) ? undefined : snapshot;
}

/** The record once its position moved to `snapshot`'s: what the position passed is no longer a gap. */
export function toALSessionConversationAt(
    gaps: readonly ALSeqRange[],
    snapshot: ALOrderingTrackSnapshot
): ALSessionConversation {
    const position = snapshot.lastContiguousSeq;
    return {
        ...snapshot,
        gaps: gaps.flatMap((gap) => gap.to <= position ? [] : [{ from: Math.max(gap.from, position + 1), to: gap.to }])
    };
}

/** A stored record's gaps, which lie above its position and hold none of its buffered sequences. */
export function decodeALSessionConversationGaps(
    value: unknown,
    snapshot: ALOrderingTrackSnapshot
): readonly ALSeqRange[] {
    const gaps = decodeALAdmissionSeqRanges(value);
    if (
        gaps.some((gap) => gap.from <= snapshot.lastContiguousSeq) ||
        snapshot.bufferedSeqs.some((seq) => gaps.some((gap) => gap.from <= seq && seq <= gap.to))
    ) {
        throw new TypeError('Persisted conversation gaps must lie above the position and hold no buffered sequence');
    }
    return gaps;
}
