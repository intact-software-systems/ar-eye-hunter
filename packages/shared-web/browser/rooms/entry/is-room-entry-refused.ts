import type { RallarRoomEntry } from './rallar-room-entry.ts';

/** Whether another attempt at this entry would get the same answer. */
export function isRoomEntryRefused(failure: RallarRoomEntry.Failure | null): boolean {
    return failure !== null && failure.kind !== 'transport' && failure.kind !== 'partial';
}
