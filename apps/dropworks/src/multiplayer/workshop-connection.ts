import type { RoomDirectorOperations } from '@shared-web/browser/director/room-director-operations.ts';
import type { RallarWsLifecycleEvent } from '@shared-web/browser/rallar-realtime-facade.ts';
import type { GroupPresenceSession, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import type { RemoteClockDeadlineComparison } from '@shared/resilience/remote-clock.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { WorldMotion } from '../challenges/challenge-world.ts';
import {
    DRAWING_CHECKPOINT_MESSAGES,
    isDrawingCheckpointRejection
} from '../drawing/drawing-checkpoint.ts';
import type { DrawingInk, DrawingStroke } from '../drawing/ink.ts';
import { TimeSeededCounter } from './time-seeded-counter.ts';
import type { WorkshopDraft } from './workshop-draft.ts';
import { WorkshopDrawing } from './workshop-drawing.ts';
import { WorkshopEdits } from './workshop-edits.ts';
import { WorkshopGuest } from './workshop-guest.ts';
import { WorkshopHost } from './workshop-host.ts';
import { WorkshopInput } from './workshop-input.ts';
import type { WorkshopPacket } from './workshop-protocol.ts';
import { findWorkshopSeat } from './workshop-role.ts';
import type { WorkshopRole } from './workshop-role.ts';
import { WorkshopSuccession } from './workshop-succession.ts';
import type { WorkshopTransport } from './workshop-transport.ts';

export namespace WorkshopConnection {
    /** What the board shows of the shared workshop. */
    export interface Events {
        state(state: WorkshopRole.State, changed: boolean): void;
        /** A new appointment: the board waits for its round. */
        authority(isHost: boolean): void;
        problem(message: string, strokeId: string | undefined): void;
        /** The host speaks another protocol; this page must reload. */
        incompatible(): void;
        preview(sender: string, stroke: DrawingInk | null): void;
        motion(motion: WorldMotion): void;
        /** The seat lost its connection or its host: the board waits for the round again. */
        waitingForHost(): void;
    }

    /** The room operations the seat uses: the drawing's saves, the director appointment, the roster and re-entry. */
    export interface Rooms
        extends
            WorkshopDrawing.Rooms,
            Pick<RoomDirectorOperations, 'readDirector' | 'watchDirector' | 'changeDirector'> {
        onChange(listener: () => void): () => void;
        join(room: GroupRef, options: { readonly presenceOnly: true; readonly signal: AbortSignal; }): Promise<unknown>;
    }

    export interface Socket {
        status(): { readonly isOpen: boolean; };
        onStatus(listener: (status: { readonly isOpen: boolean; }) => void): () => void;
        onLifecycle(
            listener: (event: Pick<RallarWsLifecycleEvent, 'kind' | 'reason'>) => void,
            options: { readonly emitCurrent: false; }
        ): () => void;
    }

    export interface Rallar {
        readonly rooms: Rooms;
        readonly ws: Socket;
        compareDeadline(deadlineEpochMs: number): RemoteClockDeadlineComparison;
        connect(options: { readonly signal: AbortSignal; }): Promise<unknown>;
        disconnect(): Promise<void>;
    }

    export interface Session {
        readonly roomRef: GroupRef;
        snapshot(): GroupSnapshot | undefined;
        refresh(options: { readonly signal: AbortSignal; }): Promise<unknown>;
    }

    export interface Dependencies {
        readonly session: Session;
        readonly own: string;
        readonly principalId: string;
        readonly rallar: Rallar;
        readonly transport: Pick<WorkshopTransport, 'listen' | 'sendControl' | 'sendLive'>;
        readonly drafts: Pick<WorkshopDraft, 'readPending' | 'writePending' | 'clearPending' | 'close'>;
        readonly timers: Timers;
        readonly isOnline: () => boolean;
        /** The board and ink this seat opens an empty room with when it hosts first. */
        readonly initialBoard: string;
        readonly initialInk: readonly DrawingInk[];
    }

    export interface Start {
        readonly signal: AbortSignal;
        readonly events: Events;
    }

    export type Action =
        | { readonly kind: 'undo'; }
        | { readonly kind: 'ready'; }
        | { readonly kind: 'edit'; }
        | { readonly kind: 'board'; readonly board: string; };
}

/** The player-facing problem for each edit the host did not take. */
const WORKSHOP_EDIT_MESSAGES: Readonly<Record<WorkshopEdits.Rejection, string>> = {
    'waiting-for-host': 'Waiting for host',
    'drawing-interrupted': 'Drawing interrupted',
    'attempt-changed': 'Attempt changed',
    'reservation-unavailable': 'Board full or reservation unavailable',
    'edit-declined': 'The host declined this drawing edit.',
    'draft-too-large': 'The pending stroke exceeds the drawing limit.'
};

const HEARTBEAT_MS = 1500;
const CLOCK_ENDED_REASON = 'server-clock-ended:';

/**
 * A seat's life in one workshop room: it follows the director appointment, restores the drawing after every
 * reconnect, keeps a heartbeat, re-enters the room once the server clock ends the connection, and routes what it
 * receives to the seat's host or guest role. It is the one place that tells the player about a rejection.
 */
export class WorkshopConnection {
    readonly own: string;
    readonly principalId: string;
    readonly input: WorkshopInput;
    private readonly dependencies: WorkshopConnection.Dependencies;
    private readonly counter = new TimeSeededCounter();
    private readonly serial = new KeyedSerialRuns<'workshop'>();
    private readonly flights = new SingleFlight<'reconnect' | 'seat', void>();
    private readonly lastPreview = new Map<string, number>();
    private readonly initialSeed: readonly DrawingStroke[];
    private readonly succession: WorkshopSuccession;
    private readonly edits: WorkshopEdits;
    private run: WorkshopConnection.Start | undefined = undefined;
    private director: WorkshopDrawing.Director | undefined = undefined;
    private role: WorkshopHost | WorkshopGuest | undefined = undefined;
    private needsRoomConnection = false;
    private renderingInput = false;

    constructor(dependencies: WorkshopConnection.Dependencies) {
        this.dependencies = dependencies;
        const { own, principalId, rallar, session, drafts } = dependencies;
        this.own = own;
        this.principalId = principalId;
        this.initialSeed = dependencies.initialInk.map((ink) => ({
            ...ink,
            owner: principalId,
            strokeId: crypto.randomUUID()
        }));
        this.succession = new WorkshopSuccession({
            rooms: rallar.rooms,
            session,
            seat: { principalId, sessionId: own },
            compareDeadline: (deadlineEpochMs) => rallar.compareDeadline(deadlineEpochMs),
            appointed: (director) => this.appoint(director)
        });
        this.edits = new WorkshopEdits({ own, principalId, drafts, counter: this.counter, readRole: () => this.role });
        this.input = new WorkshopInput({
            reserve: (strokeId) => this.toInputOutcome(this.edits.reserveStroke(strokeId)),
            settle: (strokeId, ink) => this.toInputOutcome(this.edits.settleStroke(strokeId, ink)),
            changed: () => this.renderInputChange(),
            problem: (message, strokeId) => this.run?.events.problem(message, strokeId)
        });
    }

    getState(): WorkshopRole.State | undefined {
        return this.role?.getState();
    }

    isHost(): boolean {
        return this.role?.isHost ?? false;
    }

    isConnected(): boolean {
        return this.role?.isConnected() ?? false;
    }

    hasIncompatiblePeers(): boolean {
        return this.role instanceof WorkshopHost && this.role.hasIncompatiblePeers();
    }

    /** The motion the host's finished round ended on. */
    getFinishedMotion(): WorldMotion | null {
        return this.role instanceof WorkshopHost ? this.role.getMotion() : null;
    }

    /** Joins the room's appointment and drawing; the abort ends the seat's connection. */
    async start(run: WorkshopConnection.Start): Promise<void> {
        this.run = run;
        const { rallar, transport, drafts, timers } = this.dependencies;
        const { signal } = run;
        const stops = [
            this.succession.watch(signal),
            transport.listen((reception) => this.receive(reception)),
            rallar.rooms.onChange(() => this.rosterChanged()),
            rallar.ws.onLifecycle((event) => {
                if (event.kind === 'disconnected' && event.reason?.startsWith(CLOCK_ENDED_REASON)) {
                    this.needsRoomConnection = true;
                }
            }, { emitCurrent: false }),
            rallar.ws.onStatus(({ isOpen }) => this.followSocket(isOpen)),
            startRepeating({ timers, intervalMs: HEARTBEAT_MS, firstRun: 'after-interval', run: () => this.beat() })
        ];
        signal.addEventListener('abort', () => {
            for (const stop of stops) {
                stop();
            }
            this.pause();
            void drafts.close();
            void rallar.disconnect().catch(() => {});
        }, { once: true });
        await this.reconnect();
    }

    act(action: WorkshopConnection.Action): Promise<void> {
        if (this.role?.getState() === undefined) {
            return Promise.resolve();
        }
        return this.input.act(action.kind, () => this.toInputOutcome(this.performAction(action)));
    }

    /** Shows the stroke this player is drawing, or clears it, to the round's other players. */
    sendPreview(stroke: DrawingInk | null): void {
        const role = this.role;
        const state = role?.getState();
        const signal = this.run?.signal;
        if (role === undefined || state === undefined || signal === undefined) {
            return;
        }
        const preview = {
            type: 'preview',
            directorEpoch: role.director.epoch,
            epoch: state.epoch,
            number: this.counter.next(),
            stroke
        } as const;
        void this.dependencies.transport.sendLive(preview, state.players, signal).catch(() => {});
    }

    /** Streams the host's running drop; the frame with a result finishes the round. */
    advance(motion: WorldMotion, result: string): void {
        if (this.role instanceof WorkshopHost) {
            this.role.advance(motion, result);
        }
    }

    private appoint(director: WorkshopDrawing.Director): void {
        if (this.director !== undefined && director.epoch <= this.director.epoch) {
            return;
        }
        this.director = director;
        this.pause();
        this.role?.retire();
        this.lastPreview.clear();
        this.role = this.createRole(director);
        this.run?.events.authority(this.role.isHost);
        if (this.run !== undefined && !this.flights.isInFlight('reconnect') && this.isSocketOpen()) {
            void this.reconnect();
        }
    }

    private createRole(director: WorkshopDrawing.Director): WorkshopHost | WorkshopGuest {
        const { own, principalId, session, transport, initialBoard } = this.dependencies;
        const dependencies: WorkshopRole.Dependencies = {
            director,
            own,
            session,
            transport,
            enqueue: (operation) => this.enqueue(operation),
            nowMs: () => performance.now(),
            signal: this.requireRun().signal,
            rendered: (state, changed) => this.showState(state, changed),
            rejected: (rejection) => this.reportRejection(rejection)
        };
        if (director.principalId === principalId && director.sessionId === own) {
            const isSocketOpen = () => this.isSocketOpen();
            return new WorkshopHost({ ...dependencies, initialBoard, initialSeed: this.initialSeed, isSocketOpen });
        }
        return new WorkshopGuest({
            ...dependencies,
            attemptOpened: () => this.input.clearStrokes(),
            motion: (motion) => this.run?.events.motion(motion)
        });
    }

    /** Restores the drawing under the current appointment; a call while one runs joins it. */
    private reconnect(): Promise<void> {
        const reconnecting = this.flights.run('reconnect', () => this.enqueue(() => this.attach()));
        reconnecting.catch(() => {});
        return reconnecting;
    }

    private async attach(): Promise<void> {
        const { session, rallar } = this.dependencies;
        const signal = this.requireRun().signal;
        const join = this.counter.next();
        await session.refresh({ signal });
        await this.succession.refresh(signal);
        const role = this.role;
        if (role === undefined) {
            return;
        }
        const drawing = new WorkshopDrawing({ rooms: rallar.rooms, session, director: role.director, signal });
        const restored = drawing.setCheckpoint(session.snapshot()?.group.checkpoint);
        if (restored.left !== undefined) {
            this.reportRejection(restored.left);
            return;
        }
        await role.attach({ drawing, join });
    }

    private pause(): void {
        this.role?.detach();
        this.input.reset();
        this.run?.events.waitingForHost();
    }

    private followSocket(isOpen: boolean): void {
        if (!isOpen) {
            this.pause();
        }
        else if (
            !this.isConnected() && this.run !== undefined && !this.flights.isInFlight('seat') &&
            !this.needsRoomConnection
        ) {
            void this.reconnect();
        }
    }

    private beat(): void {
        if (this.needsRoomConnection) {
            if (this.dependencies.isOnline() && !this.flights.isInFlight('seat')) {
                void this.flights.run('seat', () => this.restoreSeat());
            }
            return;
        }
        const role = this.role;
        if (!this.isSocketOpen()) {
            return;
        }
        if (role === undefined || !role.isConnected()) {
            void this.reconnect();
        }
        else if (role instanceof WorkshopGuest) {
            if (role.beat() === 'host-silent') {
                this.pause();
            }
        }
        else {
            role.beat();
        }
    }

    /** The server clock retires the whole connection; the seat re-enters with the same guest access. */
    private async restoreSeat(): Promise<void> {
        const { rallar, session } = this.dependencies;
        const signal = this.requireRun().signal;
        try {
            await rallar.connect({ signal });
            await rallar.rooms.join(session.roomRef, { presenceOnly: true, signal });
            await this.reconnect();
            this.needsRoomConnection = false;
        }
        catch (error) {
            if (!signal.aborted) {
                this.run?.events.problem(toError(error).message, undefined);
            }
        }
    }

    private rosterChanged(): void {
        if (this.role instanceof WorkshopHost) {
            this.role.rosterChanged();
        }
    }

    private receive(reception: WorkshopTransport.Reception): void {
        const { packet, senderId } = reception;
        const role = this.role;
        const seat = findWorkshopSeat(this.dependencies.session, senderId);
        if (senderId === this.own || role === undefined || !role.isConnected() || seat === undefined) {
            return;
        }
        packet.fold(
            (rejection) => this.receiveOtherBuild(role, rejection, senderId),
            (received) => this.receivePacket(role, received, seat)
        );
    }

    private receivePacket(
        role: WorkshopHost | WorkshopGuest,
        packet: WorkshopPacket,
        seat: GroupPresenceSession
    ): void {
        if (packet.directorEpoch !== role.director.epoch) {
            return;
        }
        if (packet.type === 'incompatible') {
            if (packet.recipient === this.own && seat.sessionId === role.director.sessionId) {
                this.run?.events.incompatible();
            }
        }
        else if (packet.type === 'preview') {
            this.showPreview(role, packet, seat.sessionId);
        }
        else {
            role.receive(packet, seat);
        }
    }

    /** A guest whose host runs another build must reload; a host refuses a newcomer on another build. */
    private receiveOtherBuild(
        role: WorkshopHost | WorkshopGuest,
        rejection: WorkshopPacket.Rejection,
        sender: string
    ): void {
        if (role instanceof WorkshopGuest) {
            if (rejection !== 'malformed-packet' && sender === role.director.sessionId) {
                this.run?.events.incompatible();
            }
        }
        else if (rejection === 'other-protocol-hello') {
            role.refuseIncompatible(sender);
        }
    }

    private showPreview(role: WorkshopRole, packet: WorkshopPacket.Preview, sender: string): void {
        const state = role.getState();
        if (
            state?.mode === 'drawing' && state.epoch === packet.epoch && state.players.includes(sender) &&
            packet.number > (this.lastPreview.get(sender) ?? 0)
        ) {
            this.lastPreview.set(sender, packet.number);
            this.run?.events.preview(sender, packet.stroke);
        }
    }

    private showState(state: WorkshopRole.State, changed: boolean): void {
        this.run?.events.state(state, changed);
        if (!this.renderingInput) {
            this.resendDraft();
        }
    }

    /** An input change shows the round again; the draft's own resend must not start another resend. */
    private renderInputChange(): void {
        this.renderingInput = true;
        try {
            this.role?.render(true);
        }
        finally {
            this.renderingInput = false;
        }
    }

    /** A kept draft is resent in stroke order, so a stroke begun meanwhile reserves after it (B2). */
    private resendDraft(): void {
        const pending = this.dependencies.drafts.readPending();
        if (pending !== undefined && this.input.pending === null && !this.edits.isSendingDraft()) {
            void this.input.act('resend', () => this.toInputOutcome(this.edits.sendDraft(pending)));
        }
    }

    private performAction(action: WorkshopConnection.Action): Promise<WorkshopEdits.Outcome> {
        switch (action.kind) {
            case 'undo':
                return this.edits.undo();
            case 'ready':
                return this.edits.toggleReady();
            default:
                return this.edits.request(action);
        }
    }

    /** Runs one operation after every operation queued before it; a failure is told to the player. */
    private enqueue<T>(operation: () => Promise<T>): Promise<T> {
        const signal = this.requireRun().signal;
        const queued = this.serial.run('workshop', () => {
            signal.throwIfAborted();
            return operation();
        });
        queued.catch((error: unknown) => {
            if (!signal.aborted) {
                this.run?.events.problem(toError(error).message, undefined);
            }
        });
        return queued;
    }

    private reportRejection(rejection: WorkshopDrawing.Rejection): void {
        const message = isDrawingCheckpointRejection(rejection)
            ? DRAWING_CHECKPOINT_MESSAGES[rejection]
            : 'The workshop could not open this board.';
        this.run?.events.problem(message, undefined);
    }

    private async toInputOutcome(outcome: Promise<WorkshopEdits.Outcome>): Promise<WorkshopInput.Outcome> {
        return (await outcome).mapLeft((rejection) => WORKSHOP_EDIT_MESSAGES[rejection]);
    }

    private isSocketOpen(): boolean {
        return this.dependencies.rallar.ws.status().isOpen;
    }

    private requireRun(): WorkshopConnection.Start {
        if (this.run === undefined) {
            throw new Error('The workshop connection has not started.');
        }
        return this.run;
    }
}
