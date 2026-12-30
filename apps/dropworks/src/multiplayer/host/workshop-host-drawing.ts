import type { GroupPresenceSession } from '@shared/api/group-types.ts';
import { KeyedRateLimiter } from '@shared/cache/keyed-rate-limiter.ts';
import { Either } from '@shared/resilience/Either.ts';
import { mayDraw } from '../../challenges/one-line.ts';

import type { WorldMotion } from '../../challenges/challenge-world.ts';
import type {
    DrawingActivateEvent,
    DrawingEvent,
    UnstampedDrawingEvent
} from '../../drawing/drawing-event.ts';
import type { DrawingSeat, DrawingState } from '../../drawing/drawing-model.ts';
import type { DrawingStroke } from '../../drawing/ink.ts';
import type { WorkshopDrawing } from '../workshop-drawing.ts';
import type { WorkshopCommand } from '../workshop-protocol.ts';
import { refreshWorkshopDrawing } from '../workshop-role.ts';
import type { WorkshopRole } from '../workshop-role.ts';
import type { WorkshopRound } from '../workshop-round.ts';
import type { WorkshopTransport } from '../workshop-transport.ts';

export namespace WorkshopHostDrawing {
    export interface Dependencies
        extends Pick<WorkshopRole.Dependencies, 'clock' | 'director' | 'enqueue' | 'signal' | 'rejected'> {
        readonly round: WorkshopRound;
        readonly transport: Pick<WorkshopTransport, 'sendLive'>;
        /** The board and ink the host's first attempt opens with when the room holds no drawing yet. */
        readonly initialBoard: string;
        readonly initialSeed: readonly DrawingStroke[];
        readonly isSocketOpen: () => boolean;
        /** The drop's result is saved and the round finished: the host publishes it. */
        readonly finished: () => void;
    }

    /** A host-side edit of the drawing, before the host stamps the attempt it works in. */
    export type Edit = UnstampedDrawingEvent<Exclude<DrawingEvent, DrawingActivateEvent>>;

    /** Whether a command kept the attempt or opened another, whose roster starts with the host alone. */
    export type Applied = 'same-attempt' | 'new-attempt';
}

interface PendingResult {
    readonly result: string;
    readonly motion: WorldMotion;
}

// New IDs come from crypto.randomUUID on the drawing device. Bounded
// attribution leaves room for all sixteen full strokes in a retry.
const FRESH_STROKE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Saves reads: once a read did not find the drawing a guest named, that guest starts no other read for ten seconds (D1480). */
const UNFOUND_CLAIM_LIMITS: KeyedRateLimiter.Limits = { refillWindowMs: 10_000, burst: 1, maxKeys: 16 };

/**
 * The drawing the host serves for one appointment: it applies each player's command, opens attempts, freezes the
 * drawing once every player is ready, streams the running drop and saves its result. Every edit is fenced by the
 * appointment and stamped with the attempt the host works in.
 */
export class WorkshopHostDrawing {
    private readonly dependencies: WorkshopHostDrawing.Dependencies;
    private attachment: WorkshopRole.Attachment | undefined = undefined;
    private connected = false;
    private retired = false;
    private drawingAttempt = 0;
    private motion: WorldMotion | null = null;
    private frameNumber = 0;
    private pendingResult: PendingResult | undefined = undefined;
    private committing = false;
    private readonly unfoundClaims = new KeyedRateLimiter(UNFOUND_CLAIM_LIMITS);

    constructor(dependencies: WorkshopHostDrawing.Dependencies) {
        this.dependencies = dependencies;
    }

    getDrawing(): WorkshopDrawing | undefined {
        return this.attachment?.drawing;
    }

    getDrawingAttempt(): number {
        return this.drawingAttempt;
    }

    getJoin(): number | undefined {
        return this.attachment?.join;
    }

    isConnected(): boolean {
        return this.connected;
    }

    isRetired(): boolean {
        return this.retired;
    }

    /** The motion the finished round ended on, or the running drop's latest frame. */
    getMotion(): WorldMotion | null {
        return this.motion;
    }

    getFrameNumber(): number {
        return this.frameNumber;
    }

    /**
     * Restores the round from the stored drawing, opening the first attempt in an empty room, and ends every
     * reservation a previous connection left open. False when the drawing refused the first attempt or the
     * appointment ended meanwhile.
     */
    async attach(attachment: WorkshopRole.Attachment): Promise<boolean> {
        this.attachment = attachment;
        const { drawing, join } = attachment;
        const { round, initialBoard, initialSeed } = this.dependencies;
        if (drawing.state.attempt === 0) {
            const activated = await drawing.activate({ epoch: 1, board: initialBoard, seed: initialSeed });
            if (activated.left !== undefined) {
                this.dependencies.rejected(activated.left);
                return false;
            }
        }
        if (this.retired) {
            return false;
        }
        this.drawingAttempt = drawing.state.attempt;
        round.restore(drawing.state);
        // Guests keep the higher revision, so a host that attaches again never goes back to one they have seen.
        round.state.revision = Math.max(round.state.revision, join);
        this.motion = drawing.state.motion;
        await this.releaseReservations(() => true);
        if (this.retired) {
            return false;
        }
        this.connected = true;
        return true;
    }

    /** The room holds a new attempt or a freeze whose save this host had given up. */
    isRoundBehind(): boolean {
        const drawing = this.attachment?.drawing;
        return drawing !== undefined && this.dependencies.round.isBehind(drawing.state);
    }

    detach(): void {
        this.connected = false;
    }

    retire(): void {
        this.retired = true;
        this.detach();
    }

    /**
     * Reads the drawing again when the guest holds a later one; false when this build cannot restore it. A guest knows a
     * drawing only from the room, so what a read does not find is not looked for again at once.
     */
    async catchUpWithGuest(seen: Pick<WorkshopCommand, 'epoch' | 'sequence'>, sender: string): Promise<boolean> {
        const clock = this.dependencies.clock;
        if (!this.isBehindGuest(seen) || this.unfoundClaims.isHeldAt(sender, clock.nowMs())) {
            return true;
        }
        const read = await this.refreshDrawing();
        if (read && this.isBehindGuest(seen)) {
            this.unfoundClaims.allowAt(sender, clock.nowMs(), 1);
        }
        return read;
    }

    async apply(seat: GroupPresenceSession, command: WorkshopCommand): Promise<WorkshopHostDrawing.Applied> {
        const sender = seat.sessionId;
        const round = this.dependencies.round;
        const drawing = this.requireDrawing().state;
        const drawingOpen = round.state.mode === 'drawing' && !round.state.ready.includes(sender);
        switch (command.kind) {
            case 'reserve':
                if (drawingOpen && mayDraw(round.state, sender) && FRESH_STROKE_ID.test(command.strokeId)) {
                    await this.edit({
                        kind: 'reserve',
                        strokeId: command.strokeId,
                        principalId: seat.principalId,
                        sessionId: sender
                    });
                }
                return 'same-attempt';
            case 'contribution':
                if (drawingOpen) {
                    await this.edit(command.event, seat);
                }
                return 'same-attempt';
            case 'release':
                await this.releaseReservations((held) =>
                    held.strokeId === command.strokeId && held.sessionId === sender
                );
                return 'same-attempt';
            case 'ready':
                round.vote({ sender, ready: command.ready, drawing });
                await this.freezeIfReady();
                return 'same-attempt';
            default: {
                const transition = round.computeNextAttempt(sender, command, drawing).right;
                return transition === undefined ? 'same-attempt' : await this.openAttempt(transition);
            }
        }
    }

    async releaseReservations(
        released: (reservation: DrawingState['reservations'][number]) => boolean
    ): Promise<void> {
        for (const reservation of this.requireDrawing().state.reservations.filter(released)) {
            // A refused release leaves nothing held for this loop to end; edit has reported it.
            await this.edit({ kind: 'release', strokeId: reservation.strokeId });
        }
    }

    async freezeIfReady(): Promise<void> {
        const drawing = this.requireDrawing();
        if (!this.connected || !this.dependencies.isSocketOpen() || !this.dependencies.round.canFreeze(drawing.state)) {
            return;
        }
        try {
            await this.edit({ kind: 'freeze', expectedSequence: drawing.state.sequence });
        }
        catch (error) {
            // A lost reply can hide a freeze that committed.
            if (!await this.refreshDrawing()) {
                return;
            }
            if (!drawing.state.frozen) {
                throw error;
            }
        }
        this.dependencies.round.freeze(drawing.state);
    }

    /** Streams one frame of the running drop; the frame with a result is saved before the round finishes. */
    advance(motion: WorldMotion, result: string): void {
        const { round, director, transport, signal } = this.dependencies;
        if (!this.connected || round.state.mode !== 'running' || this.committing) {
            return;
        }
        this.motion = motion;
        this.frameNumber++;
        if (result === '') {
            const frame = { type: 'motion', directorEpoch: director.epoch, epoch: round.state.epoch } as const;
            const draft = { ...frame, number: this.frameNumber, motion };
            void transport.sendLive(draft, round.state.players, signal).catch(() => {});
            return;
        }
        this.pendingResult = { result, motion };
        this.commitResult();
    }

    /** Commits a result that could not be saved yet. */
    commitResult(): void {
        const pending = this.pendingResult;
        const drawing = this.attachment?.drawing;
        if (pending === undefined || drawing === undefined || this.committing || !this.connected || this.retired) {
            return;
        }
        this.committing = true;
        void this.dependencies.enqueue(() => this.writeResult(drawing, pending)).catch(() => {}).finally(() => {
            this.committing = false;
        });
    }

    /** The round advances only once the drawing has accepted the new attempt's board. */
    private async openAttempt(transition: WorkshopRound.Attempt): Promise<WorkshopHostDrawing.Applied> {
        const activated = await this.requireDrawing().activate(transition);
        const opened = activated.right;
        if (opened === undefined) {
            activated.foldLeft(this.dependencies.rejected);
            return 'same-attempt';
        }
        if (this.retired) {
            return 'same-attempt';
        }
        this.drawingAttempt = transition.epoch;
        this.dependencies.round.restore(opened);
        this.frameNumber = 0;
        this.motion = null;
        this.pendingResult = undefined;
        return 'new-attempt';
    }

    private async writeResult(drawing: WorkshopDrawing, pending: PendingResult): Promise<void> {
        const current = () => !this.retired && drawing === this.attachment?.drawing;
        if (!this.connected || !current() || !await this.refreshDrawing() || !current()) {
            return;
        }
        if (drawing.state.result === '') {
            const recorded = await this.edit({
                ...pending,
                kind: 'result',
                frozenSequence: drawing.state.frozenSequence
            });
            if (recorded.left !== undefined) {
                // The drawing will refuse the same result again; the drop stays running until the host retries.
                this.pendingResult = undefined;
                return;
            }
        }
        if (!current()) {
            return;
        }
        this.motion = drawing.state.motion;
        this.dependencies.round.finish(drawing.state.result);
        this.pendingResult = undefined;
        this.dependencies.finished();
    }

    /** Every host edit is fenced by this appointment; the connection decides what its rejection shows. */
    private async edit(
        edit: WorkshopHostDrawing.Edit,
        seat: DrawingSeat = this.dependencies.director
    ): Promise<Either<WorkshopDrawing.Rejection, DrawingState>> {
        const edited = this.retired
            ? Either.ofLeft<WorkshopDrawing.Rejection, DrawingState>('director-changed')
            : await this.requireDrawing().edit({ ...edit, attempt: this.drawingAttempt }, seat);
        if (edited.left !== undefined) {
            this.dependencies.rejected(edited.left);
        }
        return edited;
    }

    /** The guest holds a later attempt, which the room can hold once a given-up save commits, or a later drawing. */
    private isBehindGuest(seen: Pick<WorkshopCommand, 'epoch' | 'sequence'>): boolean {
        const { attempt, sequence } = this.requireDrawing().state;
        return this.connected && (seen.epoch > attempt || (seen.epoch === attempt && seen.sequence > sequence));
    }

    private refreshDrawing(): Promise<boolean> {
        return refreshWorkshopDrawing(this.requireDrawing(), this.dependencies.rejected);
    }

    requireDrawing(): WorkshopDrawing {
        const drawing = this.attachment?.drawing;
        if (drawing === undefined) {
            throw new Error('The workshop host has no drawing before it attaches.');
        }
        return drawing;
    }
}
