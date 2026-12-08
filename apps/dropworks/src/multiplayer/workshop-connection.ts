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
        /** `changed` is false when only the roster note or liveness changed. */
        showRound(round: Round, changed: boolean): void;
        /** A new appointment: the board waits for its round. */
        showAppointment(isHost: boolean): void;
        /** Answers whether the board dropped the stroke it was drawing, which the other players still preview. */
        showProblem(message: string, strokeId: string | undefined): boolean;
        /** The host speaks another protocol; this page must reload. */
        showIncompatible(): void;
        showPreview(sender: string, stroke: DrawingInk | null): void;
        showMotion(motion: WorldMotion): void;
        /** The seat lost its connection or its host: the board waits for the round again. */
        showWaitingForHost(): void;
    }

    /** The round a seat shows, with what only the connection knows of it. */
    export interface Round {
        readonly state: WorkshopRole.State;
        /** The motion the host's finished round ended on; null on a guest, which is sent the motion. */
        readonly finishedMotion: WorldMotion | null;
        /** The host told a player on another build to reload. */
        readonly hasIncompatiblePeers: boolean;
        /** The seat's own undo still awaits the host. */
        readonly undoing: boolean;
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
        readonly events: Events;
        /** The seat's lifetime: its end leaves the room. */
        readonly signal: AbortSignal;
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
    private readonly events: WorkshopConnection.Events;
    private readonly signal: AbortSignal;
    private director: WorkshopDrawing.Director | undefined = undefined;
    private role: WorkshopHost | WorkshopGuest | undefined = undefined;
    private needsRoomConnection = false;
    private renderingInput = false;

    constructor(dependencies: WorkshopConnection.Dependencies) {
        this.dependencies = dependencies;
        const { own, principalId, rallar, session, drafts } = dependencies;
        this.own = own;
        this.principalId = principalId;
        this.events = dependencies.events;
        this.signal = dependencies.signal;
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
        this.edits = new WorkshopEdits({ own, principalId, drafts, counter: this.counter });
        this.input = new WorkshopInput({
            reserve: (strokeId) => this.toInputOutcome(this.edits.reserveStroke(this.role, strokeId)),
            settle: (strokeId, ink) => this.toInputOutcome(this.edits.settleStroke(this.role, strokeId, ink)),
            changed: () => this.renderInputChange(),
            problem: (message, strokeId) => this.showProblem(message, strokeId)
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

    /** The round this seat shows now, for the board to show it again. */
    getRound(): WorkshopConnection.Round | undefined {
        const state = this.role?.getState();
        return state === undefined ? undefined : this.toRound(state);
    }

    /** Joins the room's appointment and drawing; the signal's abort ends the seat's connection. */
    async start(): Promise<void> {
        const { rallar, transport, drafts, timers } = this.dependencies;
        const signal = this.signal;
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
        return this.input.act(action.kind, () => this.toInputOutcome(this.requestAction(action)));
    }

    /** Shows the stroke this player is drawing, or clears it, to the round's other players. */
    sendPreview(stroke: DrawingInk | null): void {
        const role = this.role;
        const state = role?.getState();
        if (role === undefined || state === undefined) {
            return;
        }
        const preview = {
            type: 'preview',
            directorEpoch: role.director.epoch,
            epoch: state.epoch,
            number: this.counter.next(),
            stroke
        } as const;
        void this.dependencies.transport.sendLive(preview, state.players, this.signal).catch(() => {});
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
        this.events.showAppointment(this.role.isHost);
        if (!this.flights.isInFlight('reconnect') && this.isSocketOpen()) {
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
            clock: this.dependencies.timers,
            signal: this.signal,
            rendered: (state, changed) => this.showState(state, changed),
            rejected: (rejection) => this.showRejection(rejection)
        };
        if (director.principalId === principalId && director.sessionId === own) {
            const isSocketOpen = () => this.isSocketOpen();
            return new WorkshopHost({ ...dependencies, initialBoard, initialSeed: this.initialSeed, isSocketOpen });
        }
        return new WorkshopGuest({
            ...dependencies,
            attemptOpened: () => this.input.clearStrokes(),
            motion: (motion) => this.events.showMotion(motion)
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
        const signal = this.signal;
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
            this.showRejection(restored.left);
            return;
        }
        await role.attach({ drawing, join });
    }

    private pause(): void {
        this.role?.detach();
        this.input.reset();
        this.events.showWaitingForHost();
    }

    private followSocket(isOpen: boolean): void {
        if (!isOpen) {
            this.pause();
        }
        else if (!this.isConnected() && !this.flights.isInFlight('seat') && !this.needsRoomConnection) {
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
        const signal = this.signal;
        try {
            await rallar.connect({ signal });
            await rallar.rooms.join(session.roomRef, { presenceOnly: true, signal });
            await this.reconnect();
            this.needsRoomConnection = false;
        }
        catch (error) {
            if (!signal.aborted) {
                this.showProblem(toError(error).message, undefined);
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
                this.events.showIncompatible();
            }
        }
        else if (packet.type === 'preview') {
            this.receivePreview(role, packet, seat.sessionId);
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
                this.events.showIncompatible();
            }
        }
        else if (rejection === 'other-protocol-hello') {
            role.refuseIncompatible(sender);
        }
    }

    private receivePreview(role: WorkshopRole, packet: WorkshopPacket.Preview, sender: string): void {
        const state = role.getState();
        if (
            state?.mode === 'drawing' && state.epoch === packet.epoch && state.players.includes(sender) &&
            packet.number > (this.lastPreview.get(sender) ?? 0)
        ) {
            this.lastPreview.set(sender, packet.number);
            this.events.showPreview(sender, packet.stroke);
        }
    }

    private showState(state: WorkshopRole.State, changed: boolean): void {
        this.events.showRound(this.toRound(state), changed);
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
            void this.input.act('resend', () => this.toInputOutcome(this.edits.sendDraft(this.role, pending)));
        }
    }

    private requestAction(action: WorkshopConnection.Action): Promise<WorkshopEdits.Outcome> {
        switch (action.kind) {
            case 'undo':
                return this.edits.undo(this.role);
            case 'ready':
                return this.edits.toggleReady(this.role);
            default:
                return this.edits.request(this.role, action);
        }
    }

    /** Runs one operation after every operation queued before it; a failure is told to the player. */
    private enqueue<T>(operation: () => Promise<T>): Promise<T> {
        const signal = this.signal;
        const queued = this.serial.run('workshop', () => {
            signal.throwIfAborted();
            return operation();
        });
        queued.catch((error: unknown) => {
            if (!signal.aborted) {
                this.showProblem(toError(error).message, undefined);
            }
        });
        return queued;
    }

    /** A stroke the board was still drawing when it failed is cleared from the other players' boards too. */
    private showProblem(message: string, strokeId: string | undefined): void {
        if (this.events.showProblem(message, strokeId)) {
            this.sendPreview(null);
        }
    }

    /**
     * The one decision on what a player is told of a drawing rejection: a stored drawing this build cannot restore is
     * shown; an edit the drawing's rules refused leaves the drawing as the players see it, so nothing is shown.
     */
    private showRejection(rejection: WorkshopDrawing.Rejection): void {
        if (isDrawingCheckpointRejection(rejection)) {
            this.showProblem(DRAWING_CHECKPOINT_MESSAGES[rejection], undefined);
        }
    }

    private toRound(state: WorkshopRole.State): WorkshopConnection.Round {
        const role = this.role;
        return {
            state,
            finishedMotion: role instanceof WorkshopHost ? role.getMotion() : null,
            hasIncompatiblePeers: role instanceof WorkshopHost && role.hasIncompatiblePeers(),
            undoing: this.input.pending?.kind === 'undo'
        };
    }

    private async toInputOutcome(outcome: Promise<WorkshopEdits.Outcome>): Promise<WorkshopInput.Outcome> {
        return (await outcome).mapLeft((rejection) => WORKSHOP_EDIT_MESSAGES[rejection]);
    }

    private isSocketOpen(): boolean {
        return this.dependencies.rallar.ws.status().isOpen;
    }
}
