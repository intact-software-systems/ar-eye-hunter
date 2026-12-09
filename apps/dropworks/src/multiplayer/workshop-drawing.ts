import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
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

    /** The part of a room snapshot that carries the saved drawing. */
    export interface Room {
        readonly group: { readonly checkpoint?: RoomCheckpoint; };
    }

    export interface CheckpointSave {
        readonly roomRef: GroupRef;
        readonly signal: AbortSignal;
        readonly roomCheckpoint: RoomCheckpoint.Save;
    }

    export interface Rooms {
        update(save: CheckpointSave): Promise<Room>;
    }

    export interface Session {
        readonly roomRef: GroupRef;
        /** Answers the refreshed session. */
        refresh(options: { readonly signal: AbortSignal; }): Promise<Session>;
        snapshot(): Room | undefined;
    }

    export interface Dependencies {
        readonly rooms: Rooms;
        readonly session: Session;
        readonly director: Director;
        readonly signal: AbortSignal;
    }

    /**
     * A checkpoint rejection means the room holds a drawing this build cannot restore; `director-changed` means the
     * room appointed another director, so this appointment's work ends.
     */
    export type Rejection = DrawingRuleRejection | DrawingCheckpointRejection | 'director-changed';
}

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
    setCheckpoint(saved: RoomCheckpoint | undefined): Either<DrawingCheckpointRejection, DrawingState> {
        if (saved === undefined || saved.revision <= this.revision) {
            return Either.ofRight(this.drawing);
        }
        return decodeDrawingCheckpoint(saved.value).mapRight((drawing) => {
            this.drawing = drawing;
            this.revision = saved.revision;
            return drawing;
        });
    }

    /** Reads the room again; a stored checkpoint this build cannot restore is answered and the drawing kept. */
    async refresh(): Promise<Either<DrawingCheckpointRejection, DrawingState>> {
        await this.dependencies.session.refresh({ signal: this.dependencies.signal });
        return this.setCheckpoint(this.dependencies.session.snapshot()?.group.checkpoint);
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
        const { rooms, session, signal } = this.dependencies;
        const expectedRevision = this.revision;
        let snapshot: WorkshopDrawing.Room;
        try {
            snapshot = await rooms.update({
                roomRef: session.roomRef,
                signal,
                roomCheckpoint: {
                    expectedDirectorEpoch: this.director.epoch,
                    expectedRevision,
                    value: toDrawingCheckpoint(next)
                }
            });
        }
        catch (error) {
            if (error instanceof ApiHttpError && error.mutationFailure?.code === 'room-director-changed') {
                return Either.ofLeft('director-changed');
            }
            return await this.recoverLostReply(next, expectedRevision, toError(error));
        }
        return this.setCheckpoint(snapshot.group.checkpoint);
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
