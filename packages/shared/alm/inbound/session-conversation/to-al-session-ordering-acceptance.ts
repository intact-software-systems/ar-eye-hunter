import type { ALOrderingTrackSnapshot } from '../../../al-contracts/al-runtime.ts';
import type { ALOrderingAcceptance } from '../../compute-al-ordering-observation.ts';
import {
    isALSessionConversation,
    type ALSessionBrokenConversation,
    type ALSessionConversation,
    type ALSessionConversationName
} from './al-session-conversation.ts';
import type { ALSessionArrivalStep } from './compute-al-session-conversation.ts';

/** The copy on a session's track, as the ordering observation states it. */
export interface ALSessionOrderingTrack {
    readonly trackKey: string;
    readonly seq: number;
    readonly expectedSeq: number;
    /** The record's prior for this session; `undefined` when no authority recorded the copy. */
    readonly priorSeq: number | undefined;
    readonly snapshot: ALOrderingTrackSnapshot | undefined;
    /** Whether the step is taken, not only peeked. */
    readonly apply: boolean;
}

/** A track a witness observes, and the broken record it holds in place of a conversation; `null` for none. */
export interface ALSessionWitnessedTrack extends ALSessionOrderingTrack {
    readonly broken: ALSessionBrokenConversation | null;
}

/** A session's arrival step as the ordering observation, and the record it leaves where the step is taken. */
export function toALSessionOrderingAcceptance(
    track: ALSessionOrderingTrack,
    step: ALSessionArrivalStep
): ALOrderingAcceptance {
    const position = track.snapshot?.lastContiguousSeq ?? 0;
    const priorSeq = track.priorSeq === undefined ? {} : { priorSeq: track.priorSeq };
    const observation = { trackKey: track.trackKey, seq: track.seq, ...priorSeq };
    if (step.status === 'resync-required') {
        return {
            observation: {
                ...observation,
                status: 'resync-required',
                expectedSeq: track.expectedSeq,
                lastContiguousSeq: position,
                missingRanges: [],
                releasableSeqs: []
            }
        };
    }
    const held = step.status === 'gap';
    // Peeked, a copy taken now reports its own sequence: what it alone makes contiguous.
    const lastContiguousSeq = held ? position : track.apply ? step.next.lastContiguousSeq : track.seq;
    return {
        observation: {
            ...observation,
            status: step.status,
            expectedSeq: held ? track.expectedSeq : Math.min(Number.MAX_SAFE_INTEGER, lastContiguousSeq + 1),
            lastContiguousSeq,
            missingRanges: step.missingRanges,
            releasableSeqs: step.releasableSeqs
        },
        nextSnapshot: track.apply ? step.next : track.snapshot,
        openedGaps: track.apply ? step.openedGaps : []
    };
}

/** A witness delivers nothing: its position moves to the copy, and a held copy or a gap at or below it is let go. */
export function toALSessionWitnessAcceptance(
    track: ALSessionWitnessedTrack,
    name: ALSessionConversationName,
    nowMs: number
): ALOrderingAcceptance {
    const lastContiguousSeq = Math.max(track.snapshot?.lastContiguousSeq ?? 0, track.seq);
    const bufferedSeqs = (track.snapshot?.bufferedSeqs ?? []).filter((seq) => seq > lastContiguousSeq);
    const conversation: ALSessionConversation = isALSessionConversation(track.snapshot)
        ? track.snapshot
        : { ...name, lastContiguousSeq: 0, bufferedSeqs: [], updatedAtMs: nowMs, gaps: [], arrived: [], notices: [] };
    return {
        observation: {
            status: 'witnessed',
            trackKey: track.trackKey,
            seq: track.seq,
            expectedSeq: Math.min(Number.MAX_SAFE_INTEGER, lastContiguousSeq + 1),
            lastContiguousSeq,
            missingRanges: [],
            releasableSeqs: [],
            ...(track.priorSeq === undefined ? {} : { priorSeq: track.priorSeq })
        },
        // A witnessed copy leaves a broken record as it is: the next copy entered tells what the drop owes.
        nextSnapshot: track.apply && track.broken === null
            ? toALSessionConversationAt(conversation, { lastContiguousSeq, bufferedSeqs, updatedAtMs: nowMs })
            : track.snapshot
    };
}

/** The record once its position moved to `snapshot`'s: what the position passed is no longer a gap. */
function toALSessionConversationAt(
    conversation: ALSessionConversation,
    snapshot: ALOrderingTrackSnapshot
): ALSessionConversation {
    const position = snapshot.lastContiguousSeq;
    return {
        ...conversation,
        ...snapshot,
        gaps: conversation.gaps.flatMap((gap) =>
            gap.to <= position ? [] : [{ ...gap, from: Math.max(gap.from, position + 1) }]
        )
    };
}
