import { jsonEquals } from '@shared/repository/state-utils.ts';
import {
    decodeDrawingCheckpoint,
    DRAWING_CHECKPOINT_MESSAGES,
    toDrawingCheckpoint
} from '../drawing/drawing-checkpoint.ts';
import { decodeDrawingEvent } from '../drawing/drawing-event.ts';
import { applyDrawingEvent, createEmptyDrawing } from '../drawing/drawing-model.ts';

/** One stored revision covers the board, confirmed ink and frozen physics input. */
export class WorkshopDrawing {
    state = createEmptyDrawing();
    revision = 0;

    constructor(rooms, session, director, signal) {
        this.rooms = rooms;
        this.session = session;
        this.director = director;
        this.signal = signal;
    }

    async refresh() {
        await this.session.refresh({ signal: this.signal });
        this.read(this.session.snapshot()?.group.checkpoint);
        return this.state;
    }

    read(saved) {
        if (!saved || saved.revision <= this.revision) {
            return;
        }
        const drawing = decodeDrawingCheckpoint(saved.value);
        if (drawing.left) {
            throw new Error(DRAWING_CHECKPOINT_MESSAGES[drawing.left]);
        }
        this.state = drawing.right;
        this.revision = saved.revision;
    }

    activate(attempt, board, seed) {
        const event = decodeDrawingEvent({ kind: 'activate', attempt, board, seed }).right;
        return this.save(event && applyDrawingEvent(createEmptyDrawing(), event, this.director).right);
    }

    edit(event, seat = this.director) {
        const decoded = decodeDrawingEvent(event).right;
        return this.save(decoded && applyDrawingEvent(this.state, decoded, seat).right);
    }

    async save(next) {
        if (!next) {
            return false;
        }
        const value = toDrawingCheckpoint(next);
        const expectedRevision = this.revision;
        try {
            const snapshot = await this.rooms.update({
                roomRef: this.session.roomRef,
                signal: this.signal,
                roomCheckpoint: { expectedDirectorEpoch: this.director.epoch, expectedRevision, value }
            });
            this.read(snapshot.group.checkpoint);
        }
        catch (error) {
            // Recover a save that committed before its response was lost.
            await this.refresh();
            if (this.revision !== expectedRevision + 1 || !jsonEquals(this.state, next)) {
                throw error;
            }
        }
        return true;
    }
}
