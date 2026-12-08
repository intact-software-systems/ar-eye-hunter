import { MAX_SHAPES } from '../drawing/ink.ts';

// Capture pointers immediately, while serializing one seat's reservations and
// edits. A queued stroke can follow an undo, but Ready waits for every edit.
export class WorkshopInput {
    strokes = new Set();
    pending = null;

    constructor(reserve, settle, changed, problem) {
        this.reserve = reserve;
        this.settle = settle;
        this.changed = changed;
        this.problem = problem;
    }

    reset(keepAction = false) {
        for (const stroke of this.strokes) {
            stroke.completion.resolve();
        }
        this.strokes.clear();
        if (!keepAction || this.pending?.kind === 'stroke') {
            this.pending = null;
        }
    }

    beginStroke() {
        const previous = this.pending;
        if (previous && previous.kind !== 'stroke' && previous.kind !== 'undo') {
            return;
        }
        if (this.strokes.size >= MAX_SHAPES) {
            this.problem(MAX_SHAPES + ' shapes are already awaiting confirmation. Wait for one to finish.');
            return;
        }
        const stroke = { kind: 'stroke', strokeId: crypto.randomUUID(), completion: Promise.withResolvers() };
        this.strokes.add(stroke);
        this.pending = stroke;
        const reserve = async () => {
            if (!this.strokes.has(stroke) || stroke.cancelled) {
                return false;
            }
            await this.reserve(stroke.strokeId);
            return true;
        };
        stroke.granted = previous ? previous.completion.promise.then(reserve) : reserve();
        stroke.granted.catch((error) => {
            if (!this.strokes.has(stroke)) {
                return;
            }
            this.completeStroke(stroke);
            this.problem(error.message, stroke.strokeId);
        });
        return stroke;
    }

    async endStroke(ink, stroke = this.pending) {
        if (!this.strokes.has(stroke) || stroke.ended) {
            return;
        }
        stroke.ended = true;
        stroke.cancelled = !ink;
        try {
            const granted = await stroke.granted;
            if (granted && this.strokes.has(stroke)) {
                await this.settle(stroke.strokeId, ink);
            }
        }
        catch (error) {
            if (this.strokes.has(stroke)) {
                this.problem(error.message, stroke.strokeId);
            }
        }
        finally {
            if (this.strokes.has(stroke)) {
                this.completeStroke(stroke);
            }
        }
    }

    completeStroke(stroke) {
        this.strokes.delete(stroke);
        if (this.pending === stroke) {
            this.pending = null;
        }
        stroke.completion.resolve();
        this.changed();
    }

    async act(kind, perform) {
        if (this.pending) {
            return;
        }
        const action = { kind, completion: Promise.withResolvers() };
        this.pending = action;
        this.changed();
        try {
            await perform();
        }
        catch (error) {
            this.problem(error.message);
        }
        finally {
            if (this.pending === action) {
                this.pending = null;
            }
            action.completion.resolve();
            this.changed();
        }
    }
}
