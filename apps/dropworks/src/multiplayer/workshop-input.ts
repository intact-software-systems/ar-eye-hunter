import type { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { MAX_SHAPES } from '../drawing/ink.ts';
import type { DrawingInk } from '../drawing/ink.ts';

export namespace WorkshopInput {
    /** `resend` delivers the edit a draft kept; like an undo, a new stroke may queue behind it. */
    export type ActionKind = 'undo' | 'resend' | 'ready' | 'edit' | 'board';

    /** The seat's one pending edit. */
    export interface Action {
        readonly kind: ActionKind | 'stroke';
    }

    /** A captured pointer; `granted` settles true once its reservation is held, false when it needed none or was refused. */
    export interface Stroke extends Action {
        readonly kind: 'stroke';
        readonly strokeId: string;
        readonly granted: Promise<boolean>;
    }

    /** An edit the host did not take; the left is the problem to show the player. */
    export type Outcome = Either<string, null>;

    export interface Dependencies {
        reserve(strokeId: string): Promise<Outcome>;
        /** Ink is null when the pointer ended without a shape, so only the reservation is released. */
        settle(strokeId: string, ink: DrawingInk | null): Promise<Outcome>;
        changed(): void;
        problem(message: string, strokeId: string | undefined): void;
    }
}

type StrokeEnding = 'open' | 'ended' | 'cancelled';

/** `completion` settles once the edit has finished, failed or been dropped, which releases the next one. */
interface PendingAction extends WorkshopInput.Action {
    readonly completion: PromiseWithResolvers<void>;
}

interface PendingStroke extends WorkshopInput.Stroke {
    readonly completion: PromiseWithResolvers<void>;
    ending: StrokeEnding;
}

// Capture pointers immediately, while serializing one seat's reservations and
// edits. A queued stroke can follow an undo or a resent draft, but Ready waits for every edit.
export class WorkshopInput {
    private readonly dependencies: WorkshopInput.Dependencies;
    private readonly strokes = new Map<string, PendingStroke>();
    private current: PendingAction | null = null;

    constructor(dependencies: WorkshopInput.Dependencies) {
        this.dependencies = dependencies;
    }

    get pending(): WorkshopInput.Action | null {
        return this.current;
    }

    /** Drops every stroke and the pending action. */
    reset(): void {
        this.clearStrokes();
        this.current = null;
    }

    /** Drops every stroke but keeps a pending undo or Ready, which still settles on its own. */
    clearStrokes(): void {
        for (const stroke of this.strokes.values()) {
            stroke.completion.resolve();
        }
        this.strokes.clear();
        if (this.current?.kind === 'stroke') {
            this.current = null;
        }
    }

    beginStroke(): WorkshopInput.Stroke | undefined {
        const previous = this.current;
        if (previous && !isStrokeOrdered(previous.kind)) {
            return undefined;
        }
        if (this.strokes.size >= MAX_SHAPES) {
            this.dependencies.problem(
                MAX_SHAPES + ' shapes are already awaiting confirmation. Wait for one to finish.',
                undefined
            );
            return undefined;
        }
        const grant = Promise.withResolvers<boolean>();
        const stroke: PendingStroke = {
            kind: 'stroke',
            strokeId: crypto.randomUUID(),
            completion: Promise.withResolvers<void>(),
            granted: grant.promise,
            ending: 'open'
        };
        this.strokes.set(stroke.strokeId, stroke);
        this.current = stroke;
        const reservation = previous
            ? previous.completion.promise.then(() => this.reserveStroke(stroke))
            : this.reserveStroke(stroke);
        reservation.then(grant.resolve, grant.reject);
        grant.promise.catch((error: unknown) => this.failStroke(stroke, toError(error).message));
        return stroke;
    }

    /** Ends the pointer of a begun stroke; ink is null when the pointer ended without a shape. */
    async endStroke(ink: DrawingInk | null, strokeId: string): Promise<void> {
        const pending = this.strokes.get(strokeId);
        if (pending === undefined || pending.ending !== 'open') {
            return;
        }
        pending.ending = ink === null ? 'cancelled' : 'ended';
        try {
            const granted = await pending.granted;
            const settled = granted && this.isTracked(pending)
                ? await this.dependencies.settle(pending.strokeId, ink)
                : undefined;
            if (settled?.left !== undefined && this.isTracked(pending)) {
                this.dependencies.problem(settled.left, pending.strokeId);
            }
        }
        catch (error) {
            if (this.isTracked(pending)) {
                this.dependencies.problem(toError(error).message, pending.strokeId);
            }
        }
        finally {
            if (this.isTracked(pending)) {
                this.completeStroke(pending);
            }
        }
    }

    async act(kind: WorkshopInput.ActionKind, perform: () => Promise<WorkshopInput.Outcome>): Promise<void> {
        if (this.current) {
            return;
        }
        const action: PendingAction = { kind, completion: Promise.withResolvers<void>() };
        this.current = action;
        this.dependencies.changed();
        try {
            const performed = await perform();
            if (performed.left !== undefined) {
                this.dependencies.problem(performed.left, undefined);
            }
        }
        catch (error) {
            this.dependencies.problem(toError(error).message, undefined);
        }
        finally {
            if (this.current === action) {
                this.current = null;
            }
            action.completion.resolve();
            this.dependencies.changed();
        }
    }

    private async reserveStroke(stroke: PendingStroke): Promise<boolean> {
        if (!this.isTracked(stroke) || stroke.ending === 'cancelled') {
            return false;
        }
        const reserved = await this.dependencies.reserve(stroke.strokeId);
        if (reserved.left !== undefined) {
            this.failStroke(stroke, reserved.left);
            return false;
        }
        return true;
    }

    private failStroke(stroke: PendingStroke, problem: string): void {
        if (!this.isTracked(stroke)) {
            return;
        }
        this.completeStroke(stroke);
        this.dependencies.problem(problem, stroke.strokeId);
    }

    private completeStroke(stroke: PendingStroke): void {
        this.strokes.delete(stroke.strokeId);
        if (this.current === stroke) {
            this.current = null;
        }
        stroke.completion.resolve();
        this.dependencies.changed();
    }

    private isTracked(stroke: PendingStroke): boolean {
        return this.strokes.get(stroke.strokeId) === stroke;
    }
}

/** The edits a new stroke may queue behind; Ready, a board change and edit-and-retry refuse it. */
export function isStrokeOrdered(kind: WorkshopInput.Action['kind']): boolean {
    return kind === 'stroke' || kind === 'undo' || kind === 'resend';
}
