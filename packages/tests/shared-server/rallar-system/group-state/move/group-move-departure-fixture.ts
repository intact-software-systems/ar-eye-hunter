import type { GroupMoveDepartureDeadline } from '@shared-server/rallar-system/group-state/move/group-move-deadline.ts';
import type { GroupMove } from '@shared/api/mutation/group-move.ts';

/** The departure signal for the presence generation the move pinned for that principal. */
export function toGroupMoveDeparture(move: GroupMove, principalId: string, departedAtEpochMs: number): GroupMoveDepartureDeadline {
    const participant = move.participants.find((candidate) => candidate.principalId === principalId);
    if (participant === undefined) {
        throw new Error(`The move pins no participant ${principalId}`);
    }
    return {
        kind: 'participant-departure',
        source: move.source,
        moveId: move.moveId,
        sessionId: participant.sessionId,
        generationId: participant.generationId,
        generationVersion: participant.generationVersion,
        departedAtEpochMs
    };
}
