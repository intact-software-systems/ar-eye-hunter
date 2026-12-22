import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { RoomCheckpointOperations } from '@shared-web/browser/director/room-checkpoint-operations.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomCheckpoint } from '@shared/api/room-directors/room-checkpoint.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';

import {
    decodeDrawingCheckpoint,
    toDrawingCheckpoint
} from '../drawing/drawing-checkpoint.ts';
import type { DrawingCheckpointRejection } from '../drawing/drawing-checkpoint.ts';
import type {
    DrawingActivateEvent,
    DrawingEvent
} from '../drawing/drawing-event.ts';
import {
    applyDrawingEvent,
    createEmptyDrawing
} from '../drawing/drawing-model.ts';
import type {
    DrawingRuleRejection,
    DrawingSeat,
    DrawingState
} from '../drawing/drawing-model.ts';
import type { WorkshopRound } from './workshop-round.ts';

export namespace WorkshopDrawing {
    /** The appointment whose epoch fences every save. */
    export interface Director extends DrawingSeat {
        readonly epoch: number;
    }

    export interface Dependencies {
        /** The room's checkpoint row: the drawing is saved and read there, never in the room snapshot. */
        readonly rooms: RoomCheckpointOperations;
        readonly roomRef: GroupRef;
        readonly director: Director;
        readonly signal: AbortSignal;
    }

    /**
     * A checkpoint rejection means the room holds a drawing this build cannot restore; `director-changed` means the
     * room appointed another director, so this appointment's work ends.
     */
    export type Rejection = DrawingRuleRejection | DrawingCheckpointRejection | 'director-changed';
}

/** A save or read the room has not answered by then has failed, so the edits waiting behind it go on. */
const ROOM_ANSWER_LIMIT_MS = 15_000;

/** One stored revision covers the board, confirmed ink and frozen physics input. */
export class WorkshopDrawing {
    readonly director: WorkshopDrawing.Director;
    private readonly dependencies: WorkshopDrawing.Dependencies;
    private drawing: DrawingState = createEmptyDrawing();
    private revision = 0;

    constructor(dependencies: WorkshopDrawing.Dependencies) {
        this.dependencies = dependencies;
        this.director = dependencies.director;
    }

    get state(): DrawingState {
        return this.drawing;
    }

    /** Adopts a stored checkpoint newer than the one held; an older or absent one leaves the drawing unchanged. */
    setCheckpoint(saved: RoomCheckpoint | null): Either<DrawingCheckpointRejection, DrawingState> {
        if (saved === null || saved.revision <= this.revision) {
            return Either.ofRight(this.drawing);
        }
        return decodeDrawingCheckpoint(saved.value).mapRight((drawing) => {
            this.drawing = drawing;
            this.revision = saved.revision;
            return drawing;
        });
    }

    /** Reads the room's checkpoint again; one this build cannot restore is answered and the drawing kept. */
    async refresh(): Promise<Either<DrawingCheckpointRejection, DrawingState>> {
        const { rooms, roomRef } = this.dependencies;
        return this.setCheckpoint(await rooms.readCheckpoint(roomRef, { signal: this.createAnswerLimit() }));
    }

    /** Starts a round on a fresh drawing; the host advances its round only on a right. */
    activate(attempt: WorkshopRound.Attempt): Promise<Either<WorkshopDrawing.Rejection, DrawingState>> {
        const event: DrawingActivateEvent = {
            kind: 'activate',
            attempt: attempt.epoch,
            board: attempt.board,
            seed: attempt.seed
        };
        return this.writeDrawing(applyDrawingEvent(createEmptyDrawing(), event, this.director));
    }

    edit(event: DrawingEvent, seat: DrawingSeat): Promise<Either<WorkshopDrawing.Rejection, DrawingState>> {
        return this.writeDrawing(applyDrawingEvent(this.drawing, event, seat));
    }

    private async writeDrawing(
        next: Either<WorkshopDrawing.Rejection, DrawingState>
    ): Promise<Either<WorkshopDrawing.Rejection, DrawingState>> {
        const drawing = next.right;
        if (drawing === undefined) {
            return next;
        }
        const written = await this.writeCheckpoint(drawing);
        return written.mapRight(() => drawing);
    }

    /** The stored checkpoint after the save, as the reply or a recovering read gives it back. */
    private async writeCheckpoint(next: DrawingState): Promise<Either<WorkshopDrawing.Rejection, DrawingState>> {
        const { rooms, roomRef } = this.dependencies;
        const expectedRevision = this.revision;
        let saved: RoomCheckpoint;
        try {
            saved = await rooms.saveCheckpoint({
                room: roomRef,
                signal: this.createAnswerLimit(),
                // A save is never retried: a lost reply is recovered by reading the checkpoint back.
                requestId: crypto.randomUUID(),
                save: { expectedDirectorEpoch: this.director.epoch, expectedRevision, value: toDrawingCheckpoint(next) }
            });
        }
        catch (error) {
            if (error instanceof ApiHttpError && error.mutationFailure?.code === 'room-director-changed') {
                return Either.ofLeft('director-changed');
            }
            return await this.recoverLostReply(next, expectedRevision, toError(error));
        }
        return this.setCheckpoint(saved);
    }

    private createAnswerLimit(): AbortSignal {
        return AbortSignal.any([this.dependencies.signal, AbortSignal.timeout(ROOM_ANSWER_LIMIT_MS)]);
    }

    /** Recovers a save that committed before its reply was lost; a save that did not commit fails as it did. */
    private async recoverLostReply(
        next: DrawingState,
        expectedRevision: number,
        error: Error
    ): Promise<Either<DrawingCheckpointRejection, DrawingState>> {
        const read = await this.refresh();
        if (read.right !== undefined && (this.revision !== expectedRevision + 1 || !jsonEquals(read.right, next))) {
            throw error;
        }
        return read;
    }
}
