import type { RoomCheckpointOperations } from '@shared-web/browser/director/room-checkpoint-operations.ts';
import type { RoomDirectorOperations } from '@shared-web/browser/director/room-director-operations.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { RallarWsLifecycleEvent } from '@shared-web/browser/rallar-realtime-facade.ts';
import { isLostConnectionEnd } from '@shared-web/browser/session/is-lost-connection-end.ts';
import {
    PLAYER_HOSTED_ROOM_DIRECTOR_POLICY,
    RoomDirectorSuccessionRuntime
} from '@shared-web/game/director/room-director-succession-runtime.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import type { RemoteClockDeadlineComparison } from '@shared/resilience/remote-clock.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';
import { TimeSeededCounter } from '@shared/resilience/timing/time-seeded-counter.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { WorldMotion } from '../challenges/challenge-world.ts';
import {
    DRAWING_CHECKPOINT_MESSAGES,
    isDrawingCheckpointRejection
} from '../drawing/drawing-checkpoint.ts';
import type { DrawingContribution } from '../drawing/drawing-event.ts';
import type { DrawingInk, DrawingStroke } from '../drawing/ink.ts';
import { WorkshopGuest } from './guest/workshop-guest.ts';
import { WorkshopHost } from './host/workshop-host.ts';
import { readWorkshopRestore } from './read-workshop-restore.ts';
import type { WorkshopDrafts } from './workshop-drafts.ts';
import { WorkshopDrawing } from './workshop-drawing.ts';
import { WorkshopEdits } from './workshop-edits.ts';
import { WorkshopInput } from './workshop-input.ts';
import { WorkshopReceiver } from './workshop-receiver.ts';
import type { WorkshopRole } from './workshop-role.ts';
import type { WorkshopTransport } from './workshop-transport.ts';

export namespace WorkshopConnection {
    /** What the board shows of the shared workshop. */
    export interface Events extends WorkshopReceiver.Events {
        /** `changed` is false when only the roster note or liveness changed. */
        showRound(round: Round, changed: boolean): void;
        /** A new appointment: the board waits for its round. */
        showAppointment(isHost: boolean): void;
        /** Answers whether the board dropped the stroke it was drawing, which the other players still preview. */
        showProblem(problem: Problem): boolean;
        showMotion(motion: WorldMotion): void;
        /** The board waits for the round again; `missing` is what has to come back first. */
        showWaiting(missing: Missing): void;
        /** The seat's own connection is back, or is not tried again: a board that waited for it waits for the host. */
        stopWaitingForConnection(): void;
        /** The seat itself has ended, so the board waits for nothing more. */
        showSeatEnded(): void;
    }

    /** The seat's own connection, while the page still tries to get it back, or the room's host. */
    export type Missing = 'connection' | 'host';

    export interface Problem {
        readonly message: string;
        /** The stroke it is about, when it is about one. */
        readonly strokeId: string | undefined;
        /** What failed is tried again unasked, so the problem ends with a new round that leaves nothing waiting. */
        readonly isRetried: boolean;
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
        /** The seat's own finished strokes and undos of this attempt that the round does not hold yet. */
        readonly kept: readonly DrawingContribution[];
    }

    /** The room operations the seat uses: the drawing's saves, the director appointment, the roster and re-entry. */
    export interface Rooms
        extends
            RoomCheckpointOperations,
            Pick<RoomDirectorOperations, 'readDirector' | 'watchDirector' | 'changeDirector'> {
        onChange(listener: () => void): () => void;
        join(
            room: GroupRef,
            options: { readonly presenceOnly: true; readonly signal: AbortSignal; }
        ): Promise<GroupSnapshot>;
    }

    export interface Socket {
        status(): { readonly isOpen: boolean; };
        onStatus(listener: (status: { readonly isOpen: boolean; }) => void): () => void;
        onLifecycle(
            listener: (event: Pick<RallarWsLifecycleEvent, 'kind' | 'reason'>) => void,
            options: { readonly emitCurrent: false; }
        ): () => void;
    }

    export interface Auth {
        isLoggedIn(): boolean;
        onChange(
            listener: (state: { readonly authenticated: boolean; }) => void,
            options: { readonly emitCurrent: false; }
        ): () => void;
    }

    export interface Rallar {
        readonly rooms: Rooms;
        readonly auth: Auth;
        readonly ws: Socket;
        compareDeadline(deadlineEpochMs: number): RemoteClockDeadlineComparison;
        connect(options: { readonly signal: AbortSignal; }): Promise<ApiMiddleware>;
        disconnect(): Promise<void>;
    }

    export interface Session {
        readonly roomRef: GroupRef;
        snapshot(): GroupSnapshot | undefined;
        /** Answers the refreshed session. */
        refresh(options: { readonly signal: AbortSignal; }): Promise<Session>;
    }

    export interface Dependencies {
        readonly session: Session;
        readonly own: string;
        readonly principalId: string;
        readonly rallar: Rallar;
        readonly transport: Pick<WorkshopTransport, 'listen' | 'sendControl' | 'sendLive'>;
        readonly drafts: Pick<WorkshopDrafts, 'getAll' | 'append' | 'remove' | 'close'>;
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
    'reservation-unavailable': 'Board full or reservation unavailable'
};

const HEARTBEAT_MS = 1500;

/**
 * A seat's life in one workshop room: it follows the director appointment, restores the drawing after every
 * reconnect, keeps a heartbeat, re-enters the room once the connection is lost, and routes what it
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
    private readonly initialSeed: readonly DrawingStroke[];
    private readonly succession: RoomDirectorSuccessionRuntime;
    private readonly edits: WorkshopEdits;
    private readonly receiver: WorkshopReceiver;
    private readonly events: WorkshopConnection.Events;
    private readonly ended = new AbortController();
    private readonly signal: AbortSignal;
    private director: WorkshopDrawing.Director | undefined = undefined;
    private role: WorkshopHost | WorkshopGuest | undefined = undefined;
    /** How the seat lost its whole connection, until it is back in the room. */
    private lostEnd: Pick<RallarWsLifecycleEvent, 'kind' | 'reason'> | undefined = undefined;
    private renderingInput = false;

    constructor(dependencies: WorkshopConnection.Dependencies) {
        this.dependencies = dependencies;
        const { own, principalId, rallar, session, drafts } = dependencies;
        this.own = own;
        this.principalId = principalId;
        this.events = dependencies.events;
        this.signal = AbortSignal.any([dependencies.signal, this.ended.signal]);
        this.initialSeed = dependencies.initialInk.map((ink) => ({
            ...ink,
            owner: principalId,
            strokeId: crypto.randomUUID()
        }));
        this.succession = new RoomDirectorSuccessionRuntime({
            rooms: rallar.rooms,
            session,
            seat: { principalId, sessionId: own },
            // A workshop's owner configures a player-hosted room's windows before it appoints itself.
            policy: PLAYER_HOSTED_ROOM_DIRECTOR_POLICY,
            compareDeadline: (deadlineEpochMs) => rallar.compareDeadline(deadlineEpochMs),
            appointed: (director) => this.appoint(director)
        });
        this.edits = new WorkshopEdits({
            own,
            principalId,
            drafts,
            counter: this.counter,
            refused: (strokeId) => this.showProblem(WORKSHOP_EDIT_MESSAGES['reservation-unavailable'], strokeId),
            unstored: (message) => this.showProblem(message, undefined)
        });
        this.receiver = new WorkshopReceiver({ own, session, events: dependencies.events });
        this.input = new WorkshopInput({
            reserve: (strokeId, queued) => this.toInputOutcome(this.edits.reserveStroke(this.role, strokeId, queued)),
            keep: (strokeId, ink) => this.edits.keepStroke(this.role, strokeId, ink),
            getKeptStrokeIds: () => this.edits.getKeptStrokeIds(),
            settle: (strokeId, kept) => this.toInputOutcome(this.edits.settleStroke(this.role, strokeId, kept)),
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

    /** Joins the room's appointment and drawing; the signal's abort ends the seat's connection. */
    async start(): Promise<void> {
        const { rallar, transport, drafts, timers } = this.dependencies;
        const signal = this.signal;
        const stops = [
            this.succession.watch(signal),
            transport.listen((reception) => this.receiver.receive(this.role, reception)),
            rallar.rooms.onChange(() => this.rosterChanged()),
            rallar.ws.onLifecycle((event) => this.followLifecycle(event), { emitCurrent: false }),
            rallar.ws.onStatus(({ isOpen }) => this.followSocket(isOpen)),
            rallar.auth.onChange(({ authenticated }) => this.followSession(authenticated), { emitCurrent: false }),
            startRepeating({ timers, intervalMs: HEARTBEAT_MS, firstRun: 'after-interval', run: () => this.beat() })
        ];
        signal.addEventListener('abort', () => {
            for (const stop of stops) {
                stop();
            }
            this.pause('host');
            void drafts.close();
            void rallar.disconnect().catch(() => {});
        }, { once: true });
        this.followSession(rallar.auth.isLoggedIn());
        await this.reconnect().catch((error) => {
            // The board already says that the seat has ended; nothing went wrong beside it.
            if (!this.ended.signal.aborted) {
                throw error;
            }
        });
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
        this.pause('host');
        this.role?.retire();
        this.receiver.clearPreviews();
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
            enqueueAction: (operation) => this.queue(operation),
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
        const read = await readWorkshopRestore({ session, rooms: rallar.rooms, succession: this.succession, signal });
        if (read.left !== undefined) {
            this.showProblem(read.left.reason, undefined);
            return;
        }
        // No await between taking the role and attaching it, so an appointment cannot land in between.
        const role = this.role;
        if (role === undefined) {
            return;
        }
        const roomRef = session.roomRef;
        const drawing = new WorkshopDrawing({ rooms: rallar.rooms, roomRef, director: role.director, signal });
        const restored = drawing.setCheckpoint(read.right ?? null);
        if (restored.left !== undefined) {
            this.showRejection(restored.left);
            return;
        }
        await role.attach({ drawing, join });
    }

    private followSession(authenticated: boolean): void {
        if (!authenticated) {
            this.ended.abort();
            this.events.showSeatEnded();
        }
    }

    private pause(missing: WorkshopConnection.Missing): void {
        this.role?.detach();
        this.input.reset();
        this.events.showWaiting(missing);
    }

    private followLifecycle(event: Pick<RallarWsLifecycleEvent, 'kind' | 'reason'>): void {
        if (isLostConnectionEnd(event)) {
            this.lostEnd = event;
        }
        else if (event.kind === 'disconnected' && this.lostEnd === undefined) {
            this.events.stopWaitingForConnection();
        }
    }

    private followSocket(isOpen: boolean): void {
        if (!isOpen) {
            this.pause('connection');
        }
        else if (this.lostEnd === undefined) {
            this.events.stopWaitingForConnection();
            if (!this.isConnected()) {
                void this.reconnect();
            }
        }
    }

    private beat(): void {
        if (this.lostEnd !== undefined) {
            void this.flights.run('seat', () => this.restoreSeat());
            return;
        }
        const role = this.role;
        if (!this.isSocketOpen()) {
            return;
        }
        if (!this.isConnected()) {
            void this.reconnect();
        }
        else if (role instanceof WorkshopGuest) {
            if (role.beat() === 'host-silent') {
                this.pause('host');
            }
        }
        else if (role instanceof WorkshopHost) {
            role.beat();
            // A host whose own save failed gets no state from anyone, so its heartbeat sends what it kept.
            this.resendKept();
        }
    }

    /** The whole connection is gone; the seat re-enters with the same guest access. */
    private async restoreSeat(): Promise<void> {
        const { isOnline, rallar, session } = this.dependencies;
        if (!isOnline()) {
            return;
        }
        const signal = this.signal;
        const { lostEnd } = this;
        try {
            await rallar.connect({ signal });
            await rallar.rooms.join(session.roomRef, { presenceOnly: true, signal });
            await this.reconnect();
            signal.throwIfAborted();
            if (this.lostEnd === lostEnd) {
                this.lostEnd = undefined;
                this.events.stopWaitingForConnection();
            }
            else {
                // A page hidden while it read its board has lost the new connection too, and starts over.
                this.pause('connection');
            }
        }
        catch (error) {
            this.showProblem(toError(error).message, undefined);
        }
    }

    private rosterChanged(): void {
        if (this.role instanceof WorkshopHost) {
            this.role.rosterChanged();
        }
    }

    private showState(state: WorkshopRole.State, changed: boolean): void {
        this.events.showRound(this.toRound(state), changed);
        if (!this.renderingInput) {
            this.resendKept();
        }
    }

    /** An input change shows the round again; a resend's own changes must not start another resend. */
    private renderInputChange(): void {
        this.renderingInput = true;
        try {
            this.role?.render(true);
        }
        finally {
            this.renderingInput = false;
        }
    }

    /**
     * Kept edits are resent in stroke order, so a stroke begun meanwhile reserves after them (B2). The player was told
     * when an edit was interrupted, so another interruption of its resend is not told again; a failed save is told as
     * the problem of the shape it leaves waiting.
     */
    private resendKept(): void {
        if (this.role?.getState() !== undefined && this.input.pending === null && this.edits.getKept().length > 0) {
            void this.input.act('resend', async () => {
                await this.edits.resendKept(this.role, []).catch((error) =>
                    this.showProblem(toError(error).message, this.edits.getKeptStrokeIds()[0])
                );
                return Either.ofRight(null);
            });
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

    /** Runs one operation after every operation queued before it. */
    private queue<T>(operation: () => Promise<T>): Promise<T> {
        const signal = this.signal;
        return this.serial.run('workshop', () => {
            signal.throwIfAborted();
            return operation();
        });
    }

    /** Queues another player's edit or the seat's own upkeep, and tells the player of its failure. */
    private enqueue<T>(operation: () => Promise<T>): Promise<T> {
        const queued = this.queue(operation);
        queued.catch((error) => this.showProblem(toError(error).message, undefined, false));
        return queued;
    }

    /**
     * A stroke the board was still drawing when it failed is cleared from the other players' boards too. A seat that has
     * left tells nothing.
     */
    private showProblem(message: string, strokeId: string | undefined, isAction = this.input.pending !== null): void {
        if (this.signal.aborted) {
            return;
        }
        const isRetried = this.edits.isRetried(strokeId, isAction);
        if (this.events.showProblem({ message, strokeId, isRetried })) {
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
            undoing: this.input.pending?.kind === 'undo',
            kept: this.edits.getKept().filter((kept) => kept.attempt === state.epoch)
        };
    }

    private async toInputOutcome(outcome: Promise<WorkshopEdits.Outcome>): Promise<WorkshopInput.Outcome> {
        return (await outcome).mapLeft((rejection) => WORKSHOP_EDIT_MESSAGES[rejection]);
    }

    private isSocketOpen(): boolean {
        return this.dependencies.rallar.ws.status().isOpen;
    }
}
