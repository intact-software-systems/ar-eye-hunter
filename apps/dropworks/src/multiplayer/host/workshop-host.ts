import type { GroupPresenceSession } from '@shared/api/group-types.ts';
import { KeyedRateLimiter } from '@shared/cache/keyed-rate-limiter.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { WorldMotion } from '../../challenges/challenge-world.ts';
import type { WorkshopDrawing } from '../workshop-drawing.ts';
import type { WorkshopCommand, WorkshopPacket } from '../workshop-protocol.ts';
import {
    findWorkshopSeat,
    toWorkshopState
} from '../workshop-role.ts';
import type { WorkshopRole } from '../workshop-role.ts';
import { WorkshopRound } from '../workshop-round.ts';
import { resolvePublishedAnswer, toPulse } from './resolve-published-answer.ts';
import { WorkshopHostDrawing } from './workshop-host-drawing.ts';

export namespace WorkshopHost {
    export interface Dependencies
        extends
            WorkshopRole.Dependencies,
            Pick<WorkshopHostDrawing.Dependencies, 'initialBoard' | 'initialSeed' | 'isSocketOpen'> {}
}

/**
 * How often one guest is sent the round because it says hello or sends a command that cannot be taken, such as a repeated
 * one: six times at once, then twice a second. A guest says hello and repeats a command at most once each heartbeat, with
 * one or two hellos more when it joins or an attempt opens, and its next heartbeat makes up for an answer it does not get
 * (D1480).
 */
const GUEST_ANSWER_LIMITS: KeyedRateLimiter.Limits = { refillWindowMs: 3000, burst: 6, maxKeys: 16 };

/**
 * The director's authority for one appointment: the roster, each player's commands and the round it publishes. The
 * drawing it serves applies the commands, freezes the drawing and saves the result.
 */
export class WorkshopHost implements WorkshopRole {
    readonly isHost = true;
    readonly director: WorkshopDrawing.Director;
    private readonly dependencies: WorkshopHost.Dependencies;
    private readonly round: WorkshopRound;
    private readonly drawing: WorkshopHostDrawing;
    private readonly members = new Set<string>();
    private readonly joins = new Map<string, number>();
    private readonly incompatiblePeers = new Set<string>();
    private readonly answerLimiter = new KeyedRateLimiter(GUEST_ANSWER_LIMITS);
    private state: WorkshopRole.State | undefined = undefined;
    /** The state last published, which never runs ahead of the saved drawing. */
    private published: WorkshopPacket.State | undefined = undefined;

    constructor(dependencies: WorkshopHost.Dependencies) {
        this.dependencies = dependencies;
        this.director = dependencies.director;
        this.round = new WorkshopRound(dependencies.initialBoard, dependencies.own);
        const { director, transport, enqueue, clock, signal, rejected, initialBoard, initialSeed, isSocketOpen } =
            dependencies;
        this.drawing = new WorkshopHostDrawing({
            director,
            round: this.round,
            transport,
            enqueue,
            clock,
            signal,
            rejected,
            initialBoard,
            initialSeed,
            isSocketOpen,
            finished: () => this.publish()
        });
    }

    getState(): WorkshopRole.State | undefined {
        return this.state;
    }

    getDrawing(): WorkshopDrawing | undefined {
        return this.drawing.getDrawing();
    }

    getDrawingAttempt(): number {
        return this.drawing.getDrawingAttempt();
    }

    getJoin(): number | undefined {
        return this.drawing.getJoin();
    }

    isConnected(): boolean {
        return this.drawing.isConnected();
    }

    /** The motion the finished round ended on. */
    getMotion(): WorldMotion | null {
        return this.drawing.getMotion();
    }

    hasIncompatiblePeers(): boolean {
        return this.incompatiblePeers.size > 0;
    }

    /** Restores the round from the stored drawing, opening the first attempt in an empty room, then publishes it. */
    async attach(attachment: WorkshopRole.Attachment): Promise<void> {
        if (await this.drawing.attach(attachment)) {
            this.members.add(this.dependencies.own);
            await this.reconcileRoster();
            this.publish();
        }
    }

    detach(): void {
        this.drawing.detach();
        this.members.clear();
    }

    retire(): void {
        this.drawing.retire();
        this.members.clear();
    }

    receive(packet: WorkshopPacket.Control | WorkshopPacket.Motion, seat: GroupPresenceSession): void {
        const sender = seat.sessionId;
        if (packet.type === 'hello') {
            if (this.allowAnswer(sender)) {
                this.receiveHello(packet, sender);
            }
        }
        else if (packet.type === 'action') {
            void this.dependencies.enqueue(async () => {
                if (!this.drawing.isRetired() && this.joins.get(sender) === packet.command.join) {
                    await this.accept(sender, packet.command);
                }
            });
        }
    }

    /** A peer on another build is told to reload and kept out of the round. */
    refuseIncompatible(sender: string): void {
        if (!this.allowAnswer(sender)) {
            return;
        }
        this.send({ type: 'incompatible', directorEpoch: this.director.epoch }, [sender]);
        this.incompatiblePeers.add(sender);
        this.members.delete(sender);
        this.joins.delete(sender);
        this.render(false);
    }

    /** The host applies its own commands in the same order as every player's. */
    async submit(command: WorkshopCommand): Promise<Either<WorkshopRole.CommandRejection, null>> {
        await this.dependencies.enqueueAction(() => this.accept(this.dependencies.own, command));
        return Either.ofRight(null);
    }

    /**
     * Commits a result that could not be saved yet and settles the roster again. A round left behind its drawing is
     * restored as after a lost connection: the host detaches, and the next heartbeat attaches it again.
     */
    beat(): void {
        this.drawing.commitResult();
        void this.dependencies.enqueue(async () =>
            this.drawing.isRoundBehind() ? this.detach() : await this.reconcileRoster()
        );
    }

    rosterChanged(): void {
        if (this.published !== undefined && this.drawing.isConnected()) {
            void this.dependencies.enqueue(() => this.reconcileRoster());
        }
    }

    /** Streams one frame of the running drop; the frame with a result is saved before the round finishes. */
    advance(motion: WorldMotion, result: string): void {
        this.drawing.advance(motion, result);
    }

    render(changed: boolean): void {
        const drawing = this.drawing.getDrawing();
        if (!this.drawing.isConnected() || this.published === undefined || drawing === undefined) {
            return;
        }
        const state = toWorkshopState(this.round.state, drawing.state, this.dependencies.own);
        if (state !== undefined) {
            this.state = state;
            this.dependencies.rendered(state, changed);
        }
    }

    private allowAnswer(sender: string): boolean {
        return this.answerLimiter.allowAt(sender, this.dependencies.clock.nowMs(), 1);
    }

    private receiveHello(packet: WorkshopPacket.Hello, sender: string): void {
        const answer = this.members.has(sender) ? resolvePublishedAnswer(this.published, packet, sender) : undefined;
        if (answer === undefined) {
            void this.dependencies.enqueue(() => this.answerHello(packet, sender));
        }
        else {
            this.send(answer, [sender]);
        }
    }

    private async answerHello(packet: WorkshopPacket.Hello, sender: string): Promise<void> {
        if (this.drawing.isRetired()) {
            return;
        }
        this.incompatiblePeers.delete(sender);
        if (!await this.drawing.catchUpWithGuest(packet, sender)) {
            return;
        }
        if (packet.epoch === this.drawing.getDrawingAttempt() && !await this.admitJoin(packet, sender)) {
            return;
        }
        if (packet.revision !== this.round.state.revision) {
            this.sendState([sender]);
            return;
        }
        this.send(toPulse(this.toStatePacket()), [sender]);
    }

    /**
     * A newer join restarts the player's drawing: its open reservation ends. Its ready vote stays, so a guest that
     * paused, after a silent host or a dropped socket, does not lose a vote the host already counted. False drops a stale
     * hello.
     */
    private async admitJoin(packet: WorkshopPacket.Hello, sender: string): Promise<boolean> {
        const previous = this.joins.get(sender);
        if (previous !== undefined && previous > packet.join) {
            return false;
        }
        if (previous !== packet.join) {
            await this.drawing.releaseReservations((reservation) => reservation.sessionId === sender);
            this.joins.set(sender, packet.join);
            this.round.state.revision++;
        }
        this.members.add(sender);
        await this.reconcileRoster();
        return true;
    }

    private async accept(sender: string, command: WorkshopCommand): Promise<void> {
        const state = this.round.state;
        if (
            command.epoch !== state.epoch || !state.players.includes(sender) || command.seq <= (state.seen[sender] ?? 0)
        ) {
            if (this.allowAnswer(sender)) {
                this.sendState([sender]);
            }
            return;
        }
        const seat = findWorkshopSeat(this.dependencies.session, sender);
        if (seat === undefined || !this.drawing.isConnected() || !await this.isCaughtUp(sender, command)) {
            return;
        }
        if (await this.drawing.apply(seat, command) === 'new-attempt') {
            this.members.clear();
            this.members.add(this.dependencies.own);
        }
        this.round.state.seen[sender] = command.seq;
        this.publish();
    }

    /** A command is judged against at least the drawing its sender saw. */
    private async isCaughtUp(sender: string, command: WorkshopCommand): Promise<boolean> {
        if (command.sequence < 1 || !await this.drawing.catchUpWithGuest(command, sender)) {
            return false;
        }
        return this.drawing.isConnected() && command.sequence <= this.drawing.requireDrawing().state.sequence;
    }

    private async reconcileRoster(): Promise<void> {
        const players = this.pruneRoster();
        const changed = JSON.stringify(this.round.state.players) !== JSON.stringify(players);
        this.round.replacePlayersAndPruneVotes(players);
        const wasDrawing = this.round.state.mode === 'drawing';
        if (wasDrawing) {
            await this.drawing.releaseReservations((reservation) => !players.includes(reservation.sessionId));
        }
        await this.drawing.freezeIfReady();
        if (changed || (wasDrawing && this.round.state.mode === 'running')) {
            this.publish();
        }
    }

    /** Drops members and incompatible peers that left the room; answers the players in session order. */
    private pruneRoster(): string[] {
        const own = this.dependencies.own;
        const active = (this.dependencies.session.snapshot()?.activeSessions ?? []).map((seat) => seat.sessionId);
        removeAbsent(this.members, active);
        if (removeAbsent(this.incompatiblePeers, active)) {
            this.render(false);
        }
        if (active.includes(own)) {
            this.members.add(own);
        }
        return [...this.members].sort();
    }

    private publish(): void {
        if (this.drawing.isRetired()) {
            return;
        }
        this.round.state.revision++;
        this.published = this.toStatePacket();
        this.render(true);
        if (this.drawing.isConnected()) {
            this.send(this.published, this.listGuests());
        }
    }

    private sendState(recipients: readonly string[]): void {
        this.published = this.toStatePacket();
        this.send(this.published, recipients);
    }

    private toStatePacket(): WorkshopPacket.State {
        const state = this.round.state;
        return {
            type: 'state',
            directorEpoch: this.director.epoch,
            state: { ...state, seen: { ...state.seen } },
            joins: Object.fromEntries(this.joins),
            sequence: this.drawing.requireDrawing().state.sequence,
            motion: this.drawing.getMotion(),
            frameNumber: this.drawing.getFrameNumber()
        };
    }

    private listGuests(): string[] {
        return [...this.members].filter((peer) => peer !== this.dependencies.own);
    }

    private send(packet: WorkshopPacket.Control, recipients: readonly string[]): void {
        if (recipients.length > 0) {
            this.dependencies.transport.sendControl(packet, recipients, this.dependencies.signal);
        }
    }
}

/** Drops the peers that left; answers whether any did. */
function removeAbsent(peers: Set<string>, active: readonly string[]): boolean {
    const absent = [...peers].filter((peer) => !active.includes(peer));
    absent.forEach((peer) => peers.delete(peer));
    return absent.length > 0;
}
