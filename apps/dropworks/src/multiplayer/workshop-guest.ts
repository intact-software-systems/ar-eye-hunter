import type { GroupPresenceSession } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import type { WorldMotion } from '../challenges/challenge-world.ts';
import type { WorkshopDrawing } from './workshop-drawing.ts';
import type { WorkshopCommand, WorkshopPacket } from './workshop-protocol.ts';
import {
    refreshWorkshopDrawing,
    toWorkshopState
} from './workshop-role.ts';
import type { WorkshopRole } from './workshop-role.ts';
import type { WorkshopRound } from './workshop-round.ts';

export namespace WorkshopGuest {
    export interface Dependencies extends WorkshopRole.Dependencies {
        /** The host opened another attempt: strokes begun for the previous one are dropped. */
        readonly attemptOpened: () => void;
        readonly motion: (motion: WorldMotion) => void;
    }

    /** Whether the host still answers; a host silent past the limit leaves the guest waiting for a new one. */
    export type Liveness = 'host-alive' | 'host-silent';
}

interface PendingCommand {
    readonly command: WorkshopCommand;
    readonly settled: (outcome: Either<WorkshopRole.CommandRejection, null>) => void;
}

const HOST_SILENCE_LIMIT_MS = 6500;

/** A player under another seat's appointment: it adopts the host's state, streams its drop and confirms commands. */
export class WorkshopGuest implements WorkshopRole {
    readonly isHost = false;
    readonly director: WorkshopDrawing.Director;
    private readonly dependencies: WorkshopGuest.Dependencies;
    /** Sent one at a time, in seq order, until the host's state shows each was applied. */
    private readonly commands = new Map<number, PendingCommand>();
    private attachment: WorkshopRole.Attachment | undefined = undefined;
    private state: WorkshopRole.State | undefined = undefined;
    private control: WorkshopRound.State | undefined = undefined;
    private confirmedJoin: number | undefined = undefined;
    private connected = false;
    private retired = false;
    private drawingAttempt = 0;
    /** When the host was last heard from; undefined while detached. */
    private lastHostAtMs: number | undefined = undefined;
    private frameNumber = 0;

    constructor(dependencies: WorkshopGuest.Dependencies) {
        this.dependencies = dependencies;
        this.director = dependencies.director;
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

    async attach(attachment: WorkshopRole.Attachment): Promise<void> {
        this.attachment = attachment;
        this.drawingAttempt = attachment.drawing.state.attempt;
        this.lastHostAtMs = this.dependencies.clock.nowMs();
        this.control = undefined;
        this.connected = true;
        this.hello();
    }

    detach(): void {
        this.connected = false;
        this.lastHostAtMs = undefined;
        const commands = [...this.commands.values()];
        this.commands.clear();
        for (const pending of commands) {
            pending.settled(Either.ofLeft('drawing-interrupted'));
        }
    }

    retire(): void {
        this.retired = true;
        this.detach();
    }

    receive(packet: WorkshopPacket.Control | WorkshopPacket.Motion, seat: GroupPresenceSession): void {
        if (seat.sessionId !== this.director.sessionId || seat.principalId !== this.director.principalId) {
            return;
        }
        if (packet.type === 'state' || packet.type === 'pulse') {
            void this.dependencies.enqueue(() => this.adoptPacket(packet));
        }
        else if (packet.type === 'motion') {
            this.showMotion(packet);
        }
    }

    submit(command: WorkshopCommand): Promise<Either<WorkshopRole.CommandRejection, null>> {
        const settled = Promise.withResolvers<Either<WorkshopRole.CommandRejection, null>>();
        this.commands.set(command.seq, { command, settled: settled.resolve });
        if (this.commands.size === 1) {
            this.flush();
        }
        return settled.promise;
    }

    /** Asks for the host's state, resends the oldest unconfirmed command, and reports a host that went silent. */
    beat(): WorkshopGuest.Liveness {
        const lastHostAtMs = this.lastHostAtMs;
        if (lastHostAtMs === undefined || this.dependencies.clock.nowMs() - lastHostAtMs > HOST_SILENCE_LIMIT_MS) {
            return 'host-silent';
        }
        this.hello();
        this.flush();
        return 'host-alive';
    }

    render(changed: boolean): void {
        const drawing = this.attachment?.drawing;
        if (!this.connected || this.confirmedJoin !== this.attachment?.join || drawing === undefined) {
            return;
        }
        const state = toWorkshopState(this.control, drawing.state, this.dependencies.own);
        if (state !== undefined) {
            this.state = state;
            this.dependencies.rendered(state, changed);
        }
    }

    private hello(): void {
        const drawing = this.attachment?.drawing.state;
        this.dependencies.transport.sendControl({
            type: 'hello',
            directorEpoch: this.director.epoch,
            join: this.attachment?.join ?? 0,
            epoch: drawing?.attempt ?? 0,
            revision: this.control?.revision ?? -1,
            sequence: drawing?.sequence ?? 0
        }, undefined);
    }

    private flush(): void {
        const pending = this.commands.values().next().value;
        if (pending !== undefined) {
            this.dependencies.transport.sendControl({
                type: 'action',
                directorEpoch: this.director.epoch,
                command: pending.command
            }, undefined);
        }
    }

    private showMotion(packet: WorkshopPacket.Motion): void {
        const state = this.state;
        if (state?.mode === 'running' && packet.epoch === state.epoch && packet.number > this.frameNumber) {
            this.lastHostAtMs = this.dependencies.clock.nowMs();
            this.frameNumber = packet.number;
            this.dependencies.motion(packet.motion);
        }
    }

    private async adoptPacket(packet: WorkshopPacket.State | WorkshopPacket.Pulse): Promise<void> {
        const drawing = this.attachment?.drawing;
        if (!this.connected || this.retired || drawing === undefined || packet.sequence < 1) {
            return;
        }
        if (packet.type === 'pulse') {
            await this.adoptPulse(drawing, packet);
        }
        else {
            await this.adoptState(drawing, packet);
        }
    }

    /** A pulse confirms the held revision once the drawing has caught up with the host's sequence. */
    private async adoptPulse(drawing: WorkshopDrawing, packet: WorkshopPacket.Pulse): Promise<void> {
        if (this.control?.revision !== packet.revision || packet.epoch !== this.drawingAttempt) {
            return;
        }
        if (packet.sequence > drawing.state.sequence && !await this.refreshDrawing(drawing)) {
            return;
        }
        if (this.connected && drawing.state.sequence >= packet.sequence) {
            this.lastHostAtMs = this.dependencies.clock.nowMs();
            this.render(false);
        }
    }

    /** The host's state is adopted only once the drawing holds what it describes. */
    private async adoptState(drawing: WorkshopDrawing, packet: WorkshopPacket.State): Promise<void> {
        const next = packet.state;
        if (next.epoch < (this.control?.epoch ?? 0) || next.revision < (this.control?.revision ?? 0)) {
            return;
        }
        const newAttempt = this.drawingAttempt !== next.epoch;
        if (newAttempt && !await this.openAttempt(drawing)) {
            return;
        }
        if (packet.sequence > drawing.state.sequence && !await this.refreshDrawing(drawing)) {
            return;
        }
        if (!this.connected || this.retired || !isDrawingCaughtUp(drawing, packet)) {
            return;
        }
        this.lastHostAtMs = this.dependencies.clock.nowMs();
        this.control = next;
        this.confirmedJoin = packet.joins[this.dependencies.own];
        this.settleCommands(next);
        this.render(true);
        this.showFinishedMotion(packet);
        if (newAttempt || this.confirmedJoin !== this.attachment?.join) {
            this.hello();
        }
    }

    private async openAttempt(drawing: WorkshopDrawing): Promise<boolean> {
        this.dependencies.attemptOpened();
        if (!await this.refreshDrawing(drawing)) {
            return false;
        }
        this.drawingAttempt = drawing.state.attempt;
        this.frameNumber = 0;
        return true;
    }

    /** A running or finished state carries the drop's motion for a guest that joined after it began. */
    private showFinishedMotion(packet: WorkshopPacket.State): void {
        const next = packet.state;
        if (
            packet.motion !== null && this.state?.epoch === next.epoch &&
            this.confirmedJoin === this.attachment?.join &&
            next.mode !== 'drawing' && packet.frameNumber >= this.frameNumber
        ) {
            this.frameNumber = packet.frameNumber;
            this.dependencies.motion(packet.motion);
        }
    }

    /** Resolves the commands the host's state shows were applied for this join, and fails those of another attempt. */
    private settleCommands(control: WorkshopRound.State): void {
        const first = this.commands.keys().next().value;
        const applied = this.confirmedJoin === this.attachment?.join ? (control.seen[this.dependencies.own] ?? 0) : 0;
        for (const [seq, pending] of this.commands) {
            if (pending.command.epoch !== control.epoch) {
                this.commands.delete(seq);
                pending.settled(Either.ofLeft('attempt-changed'));
            }
            else if (seq <= applied) {
                this.commands.delete(seq);
                pending.settled(Either.ofRight(null));
            }
        }
        if (first !== undefined && !this.commands.has(first)) {
            this.flush();
        }
    }

    private refreshDrawing(drawing: WorkshopDrawing): Promise<boolean> {
        return refreshWorkshopDrawing(drawing, this.dependencies.rejected);
    }
}

function isDrawingCaughtUp(drawing: WorkshopDrawing, packet: WorkshopPacket.State): boolean {
    const next = packet.state;
    const state = drawing.state;
    if (state.sequence < packet.sequence || state.attempt !== next.epoch) {
        return false;
    }
    return next.mode === 'drawing' || (state.frozen && state.frozenSequence === next.frozenSequence);
}
