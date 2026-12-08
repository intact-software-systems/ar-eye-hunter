import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomCheckpoint } from '@shared/api/room-directors/room-checkpoint.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    decodeDrawingCheckpoint,
    DRAWING_CHECKPOINT_MESSAGES,
    toDrawingCheckpoint
} from '../drawing/drawing-checkpoint.ts';
import type { DrawingCheckpointRejection } from '../drawing/drawing-checkpoint.ts';
import { decodeDrawingEvent } from '../drawing/drawing-event.ts';
import type { DrawingEventRejection } from '../drawing/drawing-event.ts';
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
        refresh(options: { readonly signal: AbortSignal; }): Promise<unknown>;
        snapshot(): Room | undefined;
    }

    export interface Dependencies {
        readonly rooms: Rooms;
        readonly session: Session;
        readonly director: Director;
        readonly signal: AbortSignal;
    }

    export type Rejection = DrawingEventRejection | DrawingRuleRejection;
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

    /** A room read is a runtime boundary: a checkpoint this build cannot restore fails it like a lost read. */
    async refresh(): Promise<DrawingState> {
        await this.dependencies.session.refresh({ signal: this.dependencies.signal });
        const restored = this.setCheckpoint(this.dependencies.session.snapshot()?.group.checkpoint);
        if (restored.left !== undefined) {
            throw new Error(DRAWING_CHECKPOINT_MESSAGES[restored.left]);
        }
        return this.drawing;
    }

    /** Starts a round on a fresh drawing; the host advances its round only on a right. */
    activate(attempt: WorkshopRound.Attempt): Promise<Either<WorkshopDrawing.Rejection, DrawingState>> {
        const event = { kind: 'activate', attempt: attempt.epoch, board: attempt.board, seed: attempt.seed };
        return this.writeDrawing(this.computeNext(createEmptyDrawing(), event, this.director));
    }

    edit(event: unknown, seat: DrawingSeat): Promise<Either<WorkshopDrawing.Rejection, DrawingState>> {
        return this.writeDrawing(this.computeNext(this.drawing, event, seat));
    }

    private computeNext(
        drawing: DrawingState,
        event: unknown,
        seat: DrawingSeat
    ): Either<WorkshopDrawing.Rejection, DrawingState> {
        return decodeDrawingEvent(event).flatMap(
            (rejection) => Either.ofLeft<WorkshopDrawing.Rejection, DrawingState>(rejection),
            (decoded) => applyDrawingEvent(drawing, decoded, seat)
        );
    }

    private async writeDrawing(
        next: Either<WorkshopDrawing.Rejection, DrawingState>
    ): Promise<Either<WorkshopDrawing.Rejection, DrawingState>> {
        if (next.right !== undefined) {
            await this.writeCheckpoint(next.right);
        }
        return next;
    }

    private async writeCheckpoint(next: DrawingState): Promise<void> {
        const { rooms, session, signal } = this.dependencies;
        const expectedRevision = this.revision;
        try {
            const snapshot = await rooms.update({
                roomRef: session.roomRef,
                signal,
                roomCheckpoint: {
                    expectedDirectorEpoch: this.director.epoch,
                    expectedRevision,
                    value: toDrawingCheckpoint(next)
                }
            });
            const confirmed = this.setCheckpoint(snapshot.group.checkpoint);
            if (confirmed.left !== undefined) {
                throw new Error(DRAWING_CHECKPOINT_MESSAGES[confirmed.left]);
            }
        }
        catch (error) {
            // Recover a save that committed before its response was lost.
            await this.refresh();
            if (this.revision !== expectedRevision + 1 || !jsonEquals(this.drawing, next)) {
                throw error;
            }
        }
    }
}
