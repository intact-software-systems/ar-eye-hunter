import { Either } from '@shared/resilience/Either.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';

import type { DrawingInk } from '../drawing/ink.ts';
import type { TimeSeededCounter } from './time-seeded-counter.ts';
import type { WorkshopDraft } from './workshop-draft.ts';
import type { WorkshopCommand } from './workshop-protocol.ts';
import type { WorkshopRole } from './workshop-role.ts';

export namespace WorkshopEdits {
    export type Rejection =
        | WorkshopRole.CommandRejection
        | 'waiting-for-host'
        | 'reservation-unavailable'
        | 'edit-declined'
        | 'draft-too-large';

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
        readonly drafts: Pick<WorkshopDraft, 'writePending' | 'clearPending'>;
        readonly counter: TimeSeededCounter;
    }
}

const OUTCOME_ACCEPTED: WorkshopEdits.Outcome = Either.ofRight(null);

/**
 * The seat's own edits: a stroke's reservation and ink, an undo, Ready, and the board commands. A finished stroke or
 * undo is kept as a draft until the host's drawing shows it, so a reload or a host change resends it. Each edit goes
 * through the role the seat plays under the current appointment, if any.
 */
export class WorkshopEdits {
    private readonly dependencies: WorkshopEdits.Dependencies;
    private readonly draftSends = new SingleFlight<'draft', WorkshopEdits.Outcome>();

    constructor(dependencies: WorkshopEdits.Dependencies) {
        this.dependencies = dependencies;
    }

    isSendingDraft(): boolean {
        return this.draftSends.isInFlight('draft');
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

    async reserveStroke(role: WorkshopRole | undefined, strokeId: string): Promise<WorkshopEdits.Outcome> {
        if (role?.getState()?.mode !== 'drawing') {
            return Either.ofLeft('drawing-interrupted');
        }
        const requested = await this.request(role, { kind: 'reserve', strokeId });
        if (requested.left !== undefined) {
            return requested;
        }
        return isReserved(role, strokeId) ? OUTCOME_ACCEPTED : Either.ofLeft('reservation-unavailable');
    }

    /** Contributes the ink, then releases a reservation the stroke still holds on the same drawing and join. */
    async settleStroke(
        role: WorkshopRole | undefined,
        strokeId: string,
        ink: DrawingInk | null
    ): Promise<WorkshopEdits.Outcome> {
        const drawing = role?.getDrawing();
        const join = role?.getJoin();
        try {
            return ink === null ? OUTCOME_ACCEPTED : await this.contribute(role, { kind: 'finish', strokeId, ...ink });
        }
        finally {
            if (
                role?.isConnected() && role.getDrawing() === drawing && role.getJoin() === join &&
                isReserved(role, strokeId)
            ) {
                await this.request(role, { kind: 'release', strokeId });
            }
        }
    }

    /** Undoes the player's latest confirmed stroke. */
    async undo(role: WorkshopRole | undefined): Promise<WorkshopEdits.Outcome> {
        const strokes = role?.getDrawing()?.state.strokes ?? [];
        const latest = strokes.findLast((stroke) => stroke.owner === this.dependencies.principalId);
        return latest === undefined
            ? OUTCOME_ACCEPTED
            : await this.contribute(role, { kind: 'undo', strokeId: latest.strokeId });
    }

    toggleReady(role: WorkshopRole | undefined): Promise<WorkshopEdits.Outcome> {
        const ready = role?.getState()?.ready.includes(this.dependencies.own) ?? false;
        return this.request(role, { kind: 'ready', ready: !ready });
    }

    /** Sends a kept draft once; a call while it is being sent joins that send. */
    sendDraft(role: WorkshopRole | undefined, pending: WorkshopDraft.Pending): Promise<WorkshopEdits.Outcome> {
        return this.draftSends.run('draft', () => this.deliverDraft(role, pending));
    }

    private async contribute(
        role: WorkshopRole | undefined,
        edit: Omit<WorkshopDraft.Pending, 'attempt'>
    ): Promise<WorkshopEdits.Outcome> {
        const attempt = role?.getDrawingAttempt() ?? 0;
        const written = await this.dependencies.drafts.writePending({ ...edit, attempt });
        if (written.right === undefined) {
            return Either.ofLeft('draft-too-large');
        }
        return await this.sendDraft(role, written.right);
    }

    /**
     * A draft for another attempt, or one the drawing already shows, is done. Otherwise a finish first takes its
     * reservation again, as a resent draft after a host change must.
     */
    private async deliverDraft(
        role: WorkshopRole | undefined,
        pending: WorkshopDraft.Pending
    ): Promise<WorkshopEdits.Outcome> {
        const drawing = role?.getDrawing()?.state;
        if (role === undefined || drawing === undefined) {
            return Either.ofLeft('waiting-for-host');
        }
        const finish = pending.kind === 'finish';
        if (pending.attempt === drawing.attempt && !drawing.frozen && this.isShown(role, pending) !== finish) {
            const delivered = await this.requestContribution(role, pending);
            if (delivered.left !== undefined) {
                return delivered;
            }
            if (this.isShown(role, pending) !== finish) {
                return Either.ofLeft('edit-declined');
            }
        }
        await this.dependencies.drafts.clearPending();
        return OUTCOME_ACCEPTED;
    }

    private async requestContribution(
        role: WorkshopRole,
        pending: WorkshopDraft.Pending
    ): Promise<WorkshopEdits.Outcome> {
        if (pending.kind === 'finish' && !isReserved(role, pending.strokeId)) {
            const reserved = await this.reserveStroke(role, pending.strokeId);
            if (reserved.left !== undefined) {
                return reserved;
            }
        }
        return await this.request(role, { kind: 'contribution', event: pending });
    }

    /** Whether the role's drawing shows the draft's stroke as the player's own. */
    private isShown(role: WorkshopRole, pending: WorkshopDraft.Pending): boolean {
        const strokes = role.getDrawing()?.state.strokes ?? [];
        return strokes.some((stroke) =>
            stroke.strokeId === pending.strokeId && stroke.owner === this.dependencies.principalId
        );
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
