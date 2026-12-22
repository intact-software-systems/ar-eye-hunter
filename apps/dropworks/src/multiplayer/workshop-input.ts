import type { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { DrawingContribution } from '../drawing/drawing-event.ts';
import { MAX_SHAPES } from '../drawing/ink.ts';
import type { DrawingInk } from '../drawing/ink.ts';

export namespace WorkshopInput {
    /** `resend` delivers the edits kept through a lost connection; like an undo, a new stroke may queue behind it. */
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
        /** `queued` names every stroke of this input, this one included: the others wait for their own turn. */
        reserve(strokeId: string, queued: readonly string[]): Promise<Outcome>;
        /** The player lifted the pen: the drawing is kept from now on, whatever happens to its reservation. */
        keep(strokeId: string, ink: DrawingInk): DrawingContribution;
        /** The strokes kept until the host confirms or refuses them, those of an earlier connection included. */
        getKeptStrokeIds(): readonly string[];
        /** Null when the pointer ended without a shape, so only the reservation is released. */
        settle(strokeId: string, kept: DrawingContribution | null): Promise<Outcome>;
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
// edits. A queued stroke can follow an undo or a resend, but Ready waits for every edit.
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

    /** Forgets every stroke and the pending action, so none is sent on a later connection; a kept drawing is resent. */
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
        if (new Set([...this.strokes.keys(), ...this.dependencies.getKeptStrokeIds()]).size >= MAX_SHAPES) {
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
        grant.promise.catch((error) => this.failStroke(stroke, toError(error).message));
        return stroke;
    }

    /** Ends the pointer of a begun stroke; ink is null when the pointer ended without a shape. */
    async endStroke(ink: DrawingInk | null, strokeId: string): Promise<void> {
        const pending = this.strokes.get(strokeId);
        if (pending === undefined || pending.ending !== 'open') {
            return;
        }
        pending.ending = ink === null ? 'cancelled' : 'ended';
        const kept = ink === null ? null : this.dependencies.keep(strokeId, ink);
        try {
            const granted = await pending.granted;
            const settled = granted && this.isTracked(pending)
                ? await this.dependencies.settle(pending.strokeId, kept)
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

    async act(kind: WorkshopInput.ActionKind, request: () => Promise<WorkshopInput.Outcome>): Promise<void> {
        if (this.current) {
            return;
        }
        const action: PendingAction = { kind, completion: Promise.withResolvers<void>() };
        this.current = action;
        this.dependencies.changed();
        try {
            const outcome = await request();
            if (outcome.left !== undefined) {
                this.dependencies.problem(outcome.left, undefined);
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
        const reserved = await this.dependencies.reserve(stroke.strokeId, [...this.strokes.keys()]);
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
