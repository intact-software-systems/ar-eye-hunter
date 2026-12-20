import type { ALOrderingTrackSnapshot } from '../../../al-contracts/al-runtime.ts';
import { isALSessionConversation } from './al-session-conversation.ts';

/** Whether a stored record still holds its track, which ends at `computeALOrderingRecordEndMs`. */
export function isALOrderingRecordLive(
    record: ALOrderingTrackSnapshot | undefined,
    trackTtlMs: number,
    nowMs: number
): record is ALOrderingTrackSnapshot {
    return record !== undefined && computeALOrderingRecordEndMs(record, trackTtlMs) > nowMs;
}

/**
 * When a stored record ends: one TTL after its last write, and a session's record not before the last copy it names can
 * still be delivered, so the completion of any of them finds the record to store its notice in.
 */
export function computeALOrderingRecordEndMs(record: ALOrderingTrackSnapshot, trackTtlMs: number): number {
    const idleEndMs = record.updatedAtMs + trackTtlMs;
    return isALSessionConversation(record)
        ? Math.max(idleEndMs, ...record.arrived.map((each) => each.deliverableUntilMs))
        : idleEndMs;
}
