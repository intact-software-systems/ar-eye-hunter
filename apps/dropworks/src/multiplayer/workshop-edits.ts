import { Either } from '@shared/resilience/Either.ts';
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
    /**
     * Only `reservation-unavailable` is the host's refusal, which ends the edit: the board has no place for it. After
     * any other rejection the edit was not saved for a reason that passes, and a kept one is sent again.
     */
    export type Rejection = WorkshopRole.CommandRejection | 'waiting-for-host' | 'reservation-unavailable';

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
        /** The host refused a kept drawing that was sent again. */
        readonly refused: (strokeId: string) => void;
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

    getKept(): readonly DrawingContribution[] {
        return this.dependencies.drafts.getAll();
    }

    getKeptStrokeIds(): readonly string[] {
        return this.getKept().filter((kept) => kept.kind === 'finish').map((kept) => kept.strokeId);
    }

    /**
     * Whether what failed is tried again unasked: a kept edit is. Without an action of its own under way, the seat failed
     * at another player's edit or at its own upkeep, which are too.
     */
    isRetried(strokeId: string | undefined, isActing: boolean): boolean {
        return strokeId === undefined
            ? !isActing || this.getKept().length > 0
            : this.getKeptStrokeIds().includes(strokeId);
    }

    /** Keeps a stroke its player has finished, before the host has granted its place. */
    keepStroke(role: WorkshopRole | undefined, strokeId: string, ink: DrawingInk): DrawingContribution {
        const attempt = role?.getDrawingAttempt() ?? 0;
        const finish: DrawingContribution = { kind: 'finish', attempt, strokeId, style: ink.style, packed: ink.packed };
        void this.store(this.dependencies.drafts.append(finish));
        return finish;
    }

    /**
     * Takes a place for the stroke once every edit kept before it is judged, so it overtakes none; `queued` names the
     * strokes that still wait for their own turn. A refusal ends the stroke, even one its player has finished meanwhile.
     */
    async reserveStroke(
        role: WorkshopRole | undefined,
        strokeId: string,
        queued: readonly string[]
    ): Promise<WorkshopEdits.Outcome> {
        const resent = await this.resendKept(role, queued);
        if (resent.left !== undefined) {
            return resent;
        }
        const reserved = await this.takePlace(role, strokeId);
        if (reserved.left === 'reservation-unavailable') {
            await this.store(this.dependencies.drafts.remove({ kind: 'finish', strokeId }));
        }
        return reserved;
    }

    /**
     * Sends the kept stroke; one that was not saved keeps its place for the next send. Without a stroke, only the place
     * is given back.
     */
    settleStroke(
        role: WorkshopRole | undefined,
        strokeId: string,
        kept: DrawingContribution | null
    ): Promise<WorkshopEdits.Outcome> {
        return kept === null ? this.request(role, { kind: 'release', strokeId }) : this.sendKept(role, kept);
    }

    /** Undoes the player's latest stroke, once every edit kept before the undo is judged. */
    async undo(role: WorkshopRole | undefined): Promise<WorkshopEdits.Outcome> {
        const resent = await this.resendKept(role, []);
        if (resent.left !== undefined) {
            return resent;
        }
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

    /**
     * A vote for the drop waits until every kept edit is judged, so no drop starts without one, and gives back the
     * places that would keep the drawing from freezing.
     */
    async toggleReady(role: WorkshopRole | undefined): Promise<WorkshopEdits.Outcome> {
        if (role?.getState()?.ready.includes(this.dependencies.own)) {
            return await this.request(role, { kind: 'ready', ready: false });
        }
        const resent = await this.resendKept(role, []);
        const cleared = resent.left === undefined ? await this.releaseLeftPlaces(role, undefined) : resent;
        return cleared.left === undefined ? await this.request(role, { kind: 'ready', ready: true }) : cleared;
    }

    /**
     * Sends every kept edit but the queued strokes, in the order its player made them. A refused one is reported and
     * the next is sent; at the first that was not judged, it and the rest stay kept.
     */
    async resendKept(role: WorkshopRole | undefined, queued: readonly string[]): Promise<WorkshopEdits.Outcome> {
        const waiting = this.dependencies.drafts.getAll().filter((kept) => !queued.includes(kept.strokeId));
        for (const kept of waiting) {
            const sent = await this.sendKept(role, kept);
            if (sent.left === 'reservation-unavailable') {
                this.dependencies.refused(kept.strokeId);
            }
            else if (sent.left !== undefined) {
                return sent;
            }
        }
        return OUTCOME_ACCEPTED;
    }

    /** Sends one kept edit, and keeps it no longer once the host has judged it. */
    private async sendKept(role: WorkshopRole | undefined, kept: DrawingContribution): Promise<WorkshopEdits.Outcome> {
        const delivered = await this.deliver(role, kept);
        if (delivered.left === undefined || delivered.left === 'reservation-unavailable') {
            await this.store(this.dependencies.drafts.remove(kept));
        }
        return delivered;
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
                return reserved;
            }
        }
        const requested = await this.request(role, { kind: 'contribution', event: kept });
        // The host applies a finish whose place is held, so one that is not shown was not saved, or its place was gone.
        return requested.left !== undefined || this.isDone(role, kept)
            ? requested
            : Either.ofLeft('drawing-interrupted');
    }

    private async takePlace(role: WorkshopRole | undefined, strokeId: string): Promise<WorkshopEdits.Outcome> {
        const state = role?.getState();
        if (role === undefined || state === undefined) {
            return Either.ofLeft('waiting-for-host');
        }
        const released = await this.releaseLeftPlaces(role, strokeId);
        if (released.left !== undefined) {
            return released;
        }
        const requested = mayDraw(state, this.dependencies.own)
            ? await this.request(role, { kind: 'reserve', strokeId })
            : OUTCOME_ACCEPTED;
        if (requested.left !== undefined || isReserved(role, strokeId)) {
            return requested;
        }
        // With room on the board, the host lost the save or the place, or the pen is another player's for now.
        const drawing = role.getDrawing()?.state;
        return Either.ofLeft(
            drawing !== undefined && isBoardFull(drawing) ? 'reservation-unavailable' : 'drawing-interrupted'
        );
    }

    /** Edits go one at a time, so another place this seat still holds is one whose release was lost. */
    private async releaseLeftPlaces(
        role: WorkshopRole | undefined,
        strokeId: string | undefined
    ): Promise<WorkshopEdits.Outcome> {
        const reservations = role?.getDrawing()?.state.reservations ?? [];
        for (const held of reservations) {
            if (held.sessionId === this.dependencies.own && held.strokeId !== strokeId) {
                const released = await this.request(role, { kind: 'release', strokeId: held.strokeId });
                if (released.left !== undefined) {
                    return released;
                }
            }
        }
        return OUTCOME_ACCEPTED;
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
