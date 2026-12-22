import { Either } from '@shared/resilience/Either.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { mayDraw } from '../challenges/one-line.ts';
import type { DrawingContribution } from '../drawing/drawing-event.ts';
import { isBoardFull } from '../drawing/drawing-model.ts';
import type { DrawingInk } from '../drawing/ink.ts';
import type { TimeSeededCounter } from './time-seeded-counter.ts';
import type { WorkshopDrafts } from './workshop-drafts.ts';
import type { WorkshopCommand } from './workshop-protocol.ts';
import type { WorkshopRole } from './workshop-role.ts';

export namespace WorkshopEdits {
    /** The host judged the edit and did not take it, so the edit is over. */
    export type Refusal = 'reservation-unavailable' | 'edit-declined';

    /** After a rejection that is no refusal the host may not have judged the edit: a kept one is sent again. */
    export type Rejection = WorkshopRole.CommandRejection | 'waiting-for-host' | Refusal;

    export type Outcome = Either<Rejection, null>;

    /** A command before the seat stamps its order, join, attempt and the drawing it saw. */
    export type Request =
        | WorkshopCommand.Reserve
        | WorkshopCommand.Contribution
        | WorkshopCommand.Release
        | WorkshopCommand.Ready
        | { readonly kind: 'board'; readonly board: string; }
        | { readonly kind: 'edit'; };

    export interface Dependencies {
        readonly own: string;
        readonly principalId: string;
        readonly drafts: Pick<WorkshopDrafts, 'getAll' | 'append' | 'remove'>;
        readonly counter: TimeSeededCounter;
        /** The host refused a kept drawing or undo that was sent again. */
        readonly refused: (refusal: Refusal, strokeId: string) => void;
        /** The device could not store its kept edits: they are still sent, but a reload would lose them. */
        readonly unstored: (message: string) => void;
    }
}

const OUTCOME_ACCEPTED: WorkshopEdits.Outcome = Either.ofRight(null);

/**
 * The seat's own edits: a stroke's reservation and ink, an undo, Ready, and the board commands. A stroke is kept from
 * the moment its player lifts the pen, and an undo from its start, until the host's drawing shows it or the host
 * refuses it, so a reload, a lost connection or a host change resends it. Each edit goes through the role the seat
 * plays under the current appointment, if any.
 */
export class WorkshopEdits {
    private readonly dependencies: WorkshopEdits.Dependencies;
    private readonly deliveries = new SingleFlight<string, WorkshopEdits.Outcome>();

    constructor(dependencies: WorkshopEdits.Dependencies) {
        this.dependencies = dependencies;
    }

    request(role: WorkshopRole | undefined, request: WorkshopEdits.Request): Promise<WorkshopEdits.Outcome> {
        const state = role?.getState();
        const drawing = role?.getDrawing()?.state;
        const join = role?.getJoin();
        if (
            role === undefined || state === undefined || drawing === undefined || join === undefined ||
            !role.isConnected() || !state.players.includes(this.dependencies.own) || drawing.attempt !== state.epoch
        ) {
            return Promise.resolve(Either.ofLeft('waiting-for-host'));
        }
        const header = { seq: this.dependencies.counter.next(), join, epoch: state.epoch, sequence: drawing.sequence };
        return role.submit(toWorkshopCommand(request, header));
    }

    hasKept(): boolean {
        return this.dependencies.drafts.getAll().length > 0;
    }

    getKeptStrokeIds(): readonly string[] {
        return this.dependencies.drafts.getAll().filter((kept) => kept.kind === 'finish').map((kept) => kept.strokeId);
    }

    /** Keeps a stroke its player has finished, before the host has granted its place. */
    keepStroke(role: WorkshopRole | undefined, strokeId: string, ink: DrawingInk): DrawingContribution {
        const attempt = role?.getDrawingAttempt() ?? 0;
        const finish: DrawingContribution = { kind: 'finish', attempt, strokeId, style: ink.style, packed: ink.packed };
        void this.store(this.dependencies.drafts.append(finish));
        return finish;
    }

    /** Takes a place for the stroke; a refusal ends it, even when its player has finished it meanwhile. */
    async reserveStroke(role: WorkshopRole | undefined, strokeId: string): Promise<WorkshopEdits.Outcome> {
        const reserved = await this.takePlace(role, strokeId);
        if (isRefusal(reserved.left)) {
            await this.store(this.dependencies.drafts.remove({ kind: 'finish', strokeId }));
        }
        return reserved;
    }

    /** Sends the kept stroke, then releases a reservation it still holds on the same drawing and join. */
    async settleStroke(
        role: WorkshopRole | undefined,
        strokeId: string,
        kept: DrawingContribution | null
    ): Promise<WorkshopEdits.Outcome> {
        const isSameConnection = watchConnection(role);
        try {
            return kept === null ? OUTCOME_ACCEPTED : await this.sendKept(role, kept);
        }
        finally {
            if (role !== undefined && isSameConnection() && isReserved(role, strokeId)) {
                await this.request(role, { kind: 'release', strokeId });
            }
        }
    }

    /** Undoes the player's latest confirmed stroke. */
    async undo(role: WorkshopRole | undefined): Promise<WorkshopEdits.Outcome> {
        const strokes = role?.getDrawing()?.state.strokes ?? [];
        const latest = strokes.findLast((stroke) => stroke.owner === this.dependencies.principalId);
        if (latest === undefined) {
            return OUTCOME_ACCEPTED;
        }
        const undo: DrawingContribution = {
            kind: 'undo',
            attempt: role?.getDrawingAttempt() ?? 0,
            strokeId: latest.strokeId
        };
        // Stored before it is sent, so no reload can find the stroke's own draft after the host took the undo.
        await this.store(this.dependencies.drafts.append(undo));
        return await this.sendKept(role, undo);
    }

    toggleReady(role: WorkshopRole | undefined): Promise<WorkshopEdits.Outcome> {
        const ready = role?.getState()?.ready.includes(this.dependencies.own) ?? false;
        return this.request(role, { kind: 'ready', ready: !ready });
    }

    /**
     * Sends every kept edit in the order its player made them. A refused one is reported and the next is sent; at the
     * first the host may not have judged, it and the rest stay kept.
     */
    async resendKept(role: WorkshopRole | undefined): Promise<WorkshopEdits.Outcome> {
        for (const kept of this.dependencies.drafts.getAll()) {
            const { left } = await this.sendKept(role, kept);
            if (isRefusal(left)) {
                this.dependencies.refused(left, kept.strokeId);
            }
            else if (left !== undefined) {
                return Either.ofLeft(left);
            }
        }
        return OUTCOME_ACCEPTED;
    }

    /** Sends one kept edit until the host has judged it; a call while it is being sent joins that send. */
    private sendKept(role: WorkshopRole | undefined, kept: DrawingContribution): Promise<WorkshopEdits.Outcome> {
        return this.deliveries.run(kept.kind + ':' + kept.strokeId, async () => {
            const delivered = await this.deliver(role, kept);
            if (delivered.left === undefined || isRefusal(delivered.left)) {
                await this.store(this.dependencies.drafts.remove(kept));
            }
            return delivered;
        });
    }

    /**
     * An edit for another attempt, or one the drawing already shows, is done. Otherwise a finish first takes its place
     * again, as one resent on a later connection must.
     */
    private async deliver(role: WorkshopRole | undefined, kept: DrawingContribution): Promise<WorkshopEdits.Outcome> {
        const drawing = role?.getDrawing()?.state;
        if (role === undefined || drawing === undefined) {
            return Either.ofLeft('waiting-for-host');
        }
        if (kept.attempt !== drawing.attempt || drawing.frozen || this.isDone(role, kept)) {
            return OUTCOME_ACCEPTED;
        }
        if (kept.kind === 'finish' && !isReserved(role, kept.strokeId)) {
            const reserved = await this.takePlace(role, kept.strokeId);
            if (reserved.left !== undefined) {
                return this.isDone(role, kept) ? OUTCOME_ACCEPTED : reserved;
            }
        }
        const requested = await this.requestJudged(role, { kind: 'contribution', event: kept });
        if (requested.left !== undefined || this.isDone(role, kept)) {
            return requested;
        }
        // A finish whose place was released before it arrived was not refused: it takes a place again.
        return Either.ofLeft(
            kept.kind === 'finish' && !isReserved(role, kept.strokeId) ? 'drawing-interrupted' : 'edit-declined'
        );
    }

    private async takePlace(role: WorkshopRole | undefined, strokeId: string): Promise<WorkshopEdits.Outcome> {
        const state = role?.getState();
        if (role === undefined || state?.mode !== 'drawing') {
            return Either.ofLeft('drawing-interrupted');
        }
        const requested = await this.requestJudged(role, { kind: 'reserve', strokeId });
        if (requested.left !== undefined || isReserved(role, strokeId)) {
            return requested;
        }
        const drawing = role.getDrawing()?.state;
        const isRefused = drawing === undefined || isBoardFull(drawing) || !mayDraw(state, this.dependencies.own);
        // With room on the board, the place was granted and then released: the drawing was interrupted, not refused.
        return Either.ofLeft(isRefused ? 'reservation-unavailable' : 'drawing-interrupted');
    }

    /** A host that lost its connection answers a command it never judged. */
    private async requestJudged(role: WorkshopRole, request: WorkshopEdits.Request): Promise<WorkshopEdits.Outcome> {
        const isSameConnection = watchConnection(role);
        const requested = await this.request(role, request);
        return requested.left !== undefined || isSameConnection() ? requested : Either.ofLeft('drawing-interrupted');
    }

    /** The role's drawing shows a finished stroke as the player's own, or no longer shows an undone one. */
    private isDone(role: WorkshopRole, kept: DrawingContribution): boolean {
        const strokes = role.getDrawing()?.state.strokes ?? [];
        const isShown = strokes.some((stroke) =>
            stroke.strokeId === kept.strokeId && stroke.owner === this.dependencies.principalId
        );
        return isShown === (kept.kind === 'finish');
    }

    private async store(written: Promise<void>): Promise<void> {
        try {
            await written;
        }
        catch (error) {
            this.dependencies.unstored(toError(error).message);
        }
    }
}

function isRefusal(rejection: WorkshopEdits.Rejection | undefined): rejection is WorkshopEdits.Refusal {
    return rejection === 'reservation-unavailable' || rejection === 'edit-declined';
}

/** Whether the role still serves the drawing and join it serves now. */
function watchConnection(role: WorkshopRole | undefined): () => boolean {
    const drawing = role?.getDrawing();
    const join = role?.getJoin();
    return () => role !== undefined && role.isConnected() && role.getDrawing() === drawing && role.getJoin() === join;
}

function isReserved(role: WorkshopRole, strokeId: string): boolean {
    const reservations = role.getDrawing()?.state.reservations ?? [];
    return reservations.some((reservation) => reservation.strokeId === strokeId);
}

function toWorkshopCommand(
    request: WorkshopEdits.Request,
    header: Pick<WorkshopCommand, 'seq' | 'join' | 'epoch' | 'sequence'>
): WorkshopCommand {
    return { ...request, ...header };
}
