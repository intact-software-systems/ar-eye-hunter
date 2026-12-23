import type { RoomCheckpointOperations } from '@shared-web/browser/director/room-checkpoint-operations.ts';
import type { RoomDirectorSuccessionRuntime } from '@shared-web/game/director/room-director-succession-runtime.ts';
import type { RoomCheckpoint } from '@shared/api/room-directors/room-checkpoint.ts';
import { Either } from '@shared/resilience/Either.ts';

import { requestWithAnswerLimit } from './request-with-answer-limit.ts';
import type { WorkshopConnection } from './workshop-connection.ts';

export interface ReadWorkshopRestoreInput {
    readonly session: Pick<WorkshopConnection.Session, 'roomRef' | 'refresh'>;
    readonly rooms: Pick<RoomCheckpointOperations, 'readCheckpoint'>;
    readonly succession: Pick<RoomDirectorSuccessionRuntime, 'refresh'>;
    readonly signal: AbortSignal;
}

/** What a reconnect restores from, read in order under one limit: the roster, the appointment, then the saved drawing. */
export function readWorkshopRestore(
    { session, rooms, succession, signal }: ReadWorkshopRestoreInput
): Promise<Either<RoomDirectorSuccessionRuntime.Refusal, RoomCheckpoint | null>> {
    return requestWithAnswerLimit(signal, async (limited) => {
        await session.refresh({ signal: limited });
        const claimed = await succession.refresh(limited);
        return claimed.left === undefined
            ? Either.ofRight(await rooms.readCheckpoint(session.roomRef, { signal: limited }))
            : Either.ofLeft(claimed.left);
    });
}
