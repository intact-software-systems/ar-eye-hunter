import type { GroupPresenceSession } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { WorldMotion } from '../challenges/challenge-world.ts';
import type { DrawingSeat, DrawingState } from '../drawing/drawing-model.ts';
import type { DrawingStroke } from '../drawing/ink.ts';
import type { WorkshopDrawing } from './workshop-drawing.ts';
import type { WorkshopCommand, WorkshopPacket } from './workshop-protocol.ts';
import {
    findWorkshopSeat,
    refreshWorkshopDrawing,
    toWorkshopState
} from './workshop-role.ts';
import type { WorkshopRole } from './workshop-role.ts';
import { WorkshopRound } from './workshop-round.ts';

export namespace WorkshopHost {
    export interface Dependencies extends WorkshopRole.Dependencies {
        /** The board and ink the host's first attempt opens with when the room holds no drawing yet. */
        readonly initialBoard: string;
        readonly initialSeed: readonly DrawingStroke[];
        readonly isSocketOpen: () => boolean;
    }

    /** A host-side edit of the drawing, before the host stamps the attempt it works in. */
    export type Edit =
        | { readonly kind: 'release'; readonly strokeId: string; }
        | { readonly kind: 'freeze'; readonly expectedSequence: number; }
        | {
            readonly kind: 'result';
            readonly result: string;
            readonly motion: WorldMotion;
            readonly frozenSequence: number;
        }
        | {
            readonly kind: 'reserve';
            readonly strokeId: string;
            readonly principalId: string;
            readonly sessionId: string;
        }
        | Omit<WorkshopCommand.Contribution['event'], 'attempt'>;
}

interface PendingResult {
    readonly result: string;
    readonly motion: WorldMotion;
}

// New IDs come from crypto.randomUUID on the drawing device. Bounded
// attribution leaves room for all sixteen full strokes in a retry.
const FRESH_STROKE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The director's authority for one appointment: the roster, each player's commands, freezing and the result. */
export class WorkshopHost implements WorkshopRole {
    readonly isHost = true;
    readonly director: WorkshopDrawing.Director;
    private readonly dependencies: WorkshopHost.Dependencies;
    private readonly round: WorkshopRound;
    private readonly members = new Set<string>();
    private readonly joins = new Map<string, number>();
    private readonly incompatiblePeers = new Set<string>();
    private attachment: WorkshopRole.Attachment | undefined = undefined;
    private state: WorkshopRole.State | undefined = undefined;
    private connected = false;
    private retired = false;
    private published = false;
    private drawingAttempt = 0;
    private motion: WorldMotion | null = null;
    private frameNumber = 0;
    private pendingResult: PendingResult | undefined = undefined;
    private committing = false;

    constructor(dependencies: WorkshopHost.Dependencies) {
        this.dependencies = dependencies;
        this.director = dependencies.director;
        this.round = new WorkshopRound(dependencies.initialBoard, dependencies.own);
    }

    getState(): WorkshopRole.State | undefined {
        return this.state;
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

    /** The motion the finished round ended on. */
    getMotion(): WorldMotion | null {
        return this.motion;
    }

    hasIncompatiblePeers(): boolean {
        return this.incompatiblePeers.size > 0;
    }

    /** Restores the round from the stored drawing, opening the first attempt in an empty room, then publishes it. */
    async attach(attachment: WorkshopRole.Attachment): Promise<void> {
        this.attachment = attachment;
        const { drawing, join } = attachment;
        if (drawing.state.attempt === 0) {
            const { initialBoard, initialSeed } = this.dependencies;
            const activated = await drawing.activate({ epoch: 1, board: initialBoard, seed: initialSeed });
            if (activated.left !== undefined) {
                this.dependencies.rejected(activated.left);
                return;
            }
        }
        if (this.retired) {
            return;
        }
        this.drawingAttempt = drawing.state.attempt;
        this.round.restore(drawing.state);
        this.round.state.revision = join;
        this.motion = drawing.state.motion;
        this.members.add(this.dependencies.own);
        await this.releaseReservations(drawing.state, () => true);
        if (this.retired) {
            return;
        }
        this.connected = true;
        await this.reconcileRoster();
        this.publish();
    }

    detach(): void {
        this.connected = false;
        this.members.clear();
    }

    retire(): void {
        this.retired = true;
        this.detach();
    }

    receive(packet: WorkshopPacket.Control | WorkshopPacket.Motion, seat: GroupPresenceSession): void {
        const sender = seat.sessionId;
        if (packet.type === 'hello') {
            void this.dependencies.enqueue(() => this.answerHello(packet, sender));
        }
        else if (packet.type === 'action') {
            void this.dependencies.enqueue(async () => {
                if (!this.retired && this.joins.get(sender) === packet.command.join) {
                    await this.accept(sender, packet.command);
                }
            });
        }
    }

    /** A peer on another build is told to reload and kept out of the round. */
    refuseIncompatible(sender: string): void {
        this.send({ type: 'incompatible', directorEpoch: this.director.epoch, recipient: sender }, [sender]);
        this.incompatiblePeers.add(sender);
        this.members.delete(sender);
        this.joins.delete(sender);
        this.render(false);
    }

    /** The host applies its own commands in the same order as every player's. */
    async submit(command: WorkshopCommand): Promise<Either<WorkshopRole.CommandRejection, null>> {
        await this.dependencies.enqueue(() => this.accept(this.dependencies.own, command));
        return Either.ofRight(null);
    }

    /** Commits a result that could not be saved yet and settles the roster again. */
    beat(): void {
        if (this.pendingResult !== undefined) {
            this.commitResult();
        }
        void this.dependencies.enqueue(() => this.reconcileRoster());
    }

    rosterChanged(): void {
        if (this.published && this.connected) {
            void this.dependencies.enqueue(() => this.reconcileRoster());
        }
    }

    /** Streams one frame of the running drop; the frame with a result is saved before the round finishes. */
    advance(motion: WorldMotion, result: string): void {
        if (!this.connected || this.round.state.mode !== 'running' || this.committing) {
            return;
        }
        this.motion = motion;
        this.frameNumber++;
        if (result === '') {
            const frame = {
                type: 'motion',
                directorEpoch: this.director.epoch,
                epoch: this.round.state.epoch
            } as const;
            const draft = { ...frame, number: this.frameNumber, motion };
            void this.dependencies.transport.sendLive(draft, this.round.state.players, this.dependencies.signal)
                .catch(() => {});
            return;
        }
        this.pendingResult = { result, motion };
        this.commitResult();
    }

    render(changed: boolean): void {
        const drawing = this.attachment?.drawing;
        if (!this.connected || !this.published || drawing === undefined) {
            return;
        }
        const state = toWorkshopState(this.round.state, drawing.state, this.dependencies.own);
        if (state !== undefined) {
            this.state = state;
            this.dependencies.rendered(state, changed);
        }
    }

    private async answerHello(packet: WorkshopPacket.Hello, sender: string): Promise<void> {
        if (this.retired) {
            return;
        }
        this.incompatiblePeers.delete(sender);
        if (packet.epoch === this.drawingAttempt && !await this.admitJoin(packet, sender)) {
            return;
        }
        if (packet.revision !== this.round.state.revision) {
            this.broadcast([sender]);
            return;
        }
        this.send({
            type: 'pulse',
            directorEpoch: this.director.epoch,
            epoch: this.drawingAttempt,
            revision: packet.revision,
            sequence: this.requireDrawing().state.sequence
        }, [sender]);
    }

    /** A newer join restarts the player: its vote and its open reservation end. False drops a stale hello. */
    private async admitJoin(packet: WorkshopPacket.Hello, sender: string): Promise<boolean> {
        const drawing = this.requireDrawing();
        const previous = this.joins.get(sender);
        if (previous !== undefined && previous > packet.join) {
            return false;
        }
        if (previous !== packet.join) {
            this.round.withdrawVote(sender);
            await this.releaseReservations(drawing.state, (reservation) => reservation.sessionId === sender);
            this.joins.set(sender, packet.join);
            this.round.state.revision++;
        }
        this.members.add(sender);
        if (packet.sequence > drawing.state.sequence && !await this.refreshDrawing()) {
            return false;
        }
        await this.reconcileRoster();
        return true;
    }

    private async accept(sender: string, command: WorkshopCommand): Promise<void> {
        const state = this.round.state;
        if (
            command.epoch !== state.epoch || !state.players.includes(sender) || command.seq <= (state.seen[sender] ?? 0)
        ) {
            this.broadcast();
            return;
        }
        const seat = findWorkshopSeat(this.dependencies.session, sender);
        if (seat === undefined || !this.connected || !await this.catchUp(command.sequence)) {
            return;
        }
        await this.applyCommand(seat, command);
        this.round.state.seen[sender] = command.seq;
        this.publish();
    }

    /** A command is judged against at least the drawing its sender saw. */
    private async catchUp(sequence: number): Promise<boolean> {
        const drawing = this.requireDrawing();
        if (sequence < 1) {
            return false;
        }
        if (sequence > drawing.state.sequence && !await this.refreshDrawing()) {
            return false;
        }
        return this.connected && sequence <= drawing.state.sequence;
    }

    private async applyCommand(seat: GroupPresenceSession, command: WorkshopCommand): Promise<void> {
        const sender = seat.sessionId;
        const drawing = this.requireDrawing().state;
        const drawingOpen = this.round.state.mode === 'drawing' && !this.round.state.ready.includes(sender);
        switch (command.kind) {
            case 'reserve':
                if (drawingOpen && FRESH_STROKE_ID.test(command.strokeId)) {
                    await this.edit({
                        kind: 'reserve',
                        strokeId: command.strokeId,
                        principalId: seat.principalId,
                        sessionId: sender
                    });
                }
                return;
            case 'contribution':
                if (drawingOpen) {
                    await this.edit(command.event, seat);
                }
                return;
            case 'release':
                await this.releaseReservations(
                    drawing,
                    (held) => held.strokeId === command.strokeId && held.sessionId === sender
                );
                return;
            case 'ready':
                this.round.vote({ sender, ready: command.ready, drawing });
                await this.freezeIfReady();
                return;
            default: {
                const transition = this.round.computeNextAttempt(sender, command, drawing).right;
                if (transition !== undefined) {
                    await this.openAttempt(transition);
                }
            }
        }
    }

    /** The round advances only once the drawing has accepted the new attempt's board. */
    private async openAttempt(transition: WorkshopRound.Attempt): Promise<void> {
        const activated = await this.requireDrawing().activate(transition);
        const opened = activated.right;
        if (opened === undefined) {
            activated.foldLeft(this.dependencies.rejected);
            return;
        }
        if (this.retired) {
            return;
        }
        this.drawingAttempt = transition.epoch;
        this.round.restore(opened);
        this.members.clear();
        this.members.add(this.dependencies.own);
        this.frameNumber = 0;
        this.motion = null;
        this.pendingResult = undefined;
    }

    private async reconcileRoster(): Promise<void> {
        const players = this.pruneRoster();
        const changed = JSON.stringify(this.round.state.players) !== JSON.stringify(players);
        this.round.replacePlayersAndPruneVotes(players);
        const wasDrawing = this.round.state.mode === 'drawing';
        if (wasDrawing) {
            const drawing = this.requireDrawing().state;
            await this.releaseReservations(drawing, (reservation) => !players.includes(reservation.sessionId));
        }
        await this.freezeIfReady();
        if (changed || (wasDrawing && this.round.state.mode === 'running')) {
            this.publish();
        }
    }

    /** Drops members and incompatible peers that left the room; answers the players in session order. */
    private pruneRoster(): string[] {
        const own = this.dependencies.own;
        const active = (this.dependencies.session.snapshot()?.activeSessions ?? []).map((seat) => seat.sessionId);
        for (const member of this.members) {
            if (!active.includes(member)) {
                this.members.delete(member);
            }
        }
        for (const peer of this.incompatiblePeers) {
            if (!active.includes(peer)) {
                this.incompatiblePeers.delete(peer);
                this.render(false);
            }
        }
        if (active.includes(own)) {
            this.members.add(own);
        }
        return [...this.members].sort();
    }

    private async freezeIfReady(): Promise<void> {
        const drawing = this.requireDrawing();
        if (!this.connected || !this.dependencies.isSocketOpen() || !this.round.canFreeze(drawing.state)) {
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
        this.round.freeze(drawing.state);
    }

    private commitResult(): void {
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
        this.round.finish(drawing.state.result);
        this.pendingResult = undefined;
        this.publish();
    }

    private publish(): void {
        if (this.retired) {
            return;
        }
        this.published = true;
        this.round.state.revision++;
        this.render(true);
        if (this.connected) {
            this.broadcast();
        }
    }

    private broadcast(recipients = [...this.members].filter((peer) => peer !== this.dependencies.own)): void {
        const drawing = this.attachment?.drawing;
        if (recipients.length === 0 || drawing === undefined) {
            return;
        }
        const state = this.round.state;
        this.send({
            type: 'state',
            directorEpoch: this.director.epoch,
            state: { ...state, seen: { ...state.seen } },
            joins: Object.fromEntries(this.joins),
            sequence: drawing.state.sequence,
            motion: this.motion,
            frameNumber: this.frameNumber
        }, recipients);
    }

    private send(packet: WorkshopPacket.Control, recipients: readonly string[]): void {
        this.dependencies.transport.sendControl(packet, recipients);
    }

    private async releaseReservations(
        drawing: DrawingState,
        released: (reservation: DrawingState['reservations'][number]) => boolean
    ): Promise<void> {
        for (const reservation of drawing.reservations.filter(released)) {
            // A refused release leaves nothing held for this loop to end; edit has reported it.
            await this.edit({ kind: 'release', strokeId: reservation.strokeId });
        }
    }

    /** Every host edit is fenced by this appointment; the connection decides what its rejection shows. */
    private async edit(
        edit: WorkshopHost.Edit,
        seat: DrawingSeat = this.director
    ): Promise<Either<WorkshopDrawing.Rejection, DrawingState>> {
        if (this.retired) {
            throw new Error('The room director changed.');
        }
        const edited = await this.requireDrawing().edit({ ...edit, attempt: this.drawingAttempt }, seat);
        if (edited.left !== undefined) {
            this.dependencies.rejected(edited.left);
        }
        return edited;
    }

    private refreshDrawing(): Promise<boolean> {
        return refreshWorkshopDrawing(this.requireDrawing(), this.dependencies.rejected);
    }

    private requireDrawing(): WorkshopDrawing {
        const drawing = this.attachment?.drawing;
        if (drawing === undefined) {
            throw new Error('The workshop host has no drawing before it attaches.');
        }
        return drawing;
    }
}
