import { computeCadenceBoundaryAtMs, isCadenceDue } from '@shared/resilience/timing/cadence.ts';

import type { DrawingInput } from '../board/drawing-input.ts';
import type { DropworksBoard } from '../board/dropworks-board.ts';
import { BOARD_FULL_MESSAGE } from '../board/solo-play.ts';
import { toWorldMotion } from '../challenges/challenge-world.ts';
import type { ChallengeWorld, WorldMotion } from '../challenges/challenge-world.ts';
import { MAX_SHAPES, toBoardStroke, toDrawingInk } from '../drawing/ink.ts';
import type { BoardStroke, DrawingInk } from '../drawing/ink.ts';
import type { WorkshopConnection } from './workshop-connection.ts';
import { isStrokeOrdered } from './workshop-input.ts';
import type { WorkshopRole } from './workshop-role.ts';
import type { WorkshopRound } from './workshop-round.ts';

export namespace WorkshopPlay {
    export interface Dependencies {
        readonly board: DropworksBoard;
        readonly connection: Pick<
            WorkshopConnection,
            | 'own'
            | 'principalId'
            | 'input'
            | 'getState'
            | 'isHost'
            | 'isConnected'
            | 'hasIncompatiblePeers'
            | 'getFinishedMotion'
            | 'act'
            | 'sendPreview'
            | 'advance'
        >;
        /** The room serves only this computer's loopback address. */
        readonly localOnly: boolean;
    }
}

/** The host streams its running drop at most this often; the frame with the result always goes. */
const MOTION_CADENCE_MS = 85;

const PHASE_TEXT: Readonly<Record<WorkshopRound.Mode, string>> = {
    drawing: 'Drawing',
    running: 'Under way',
    finished: 'Drop finished'
};

/** The board in a shared workshop: the room's round decides what it shows and what its controls ask the host. */
export class WorkshopPlay implements DropworksBoard.Play, WorkshopConnection.Events {
    private readonly board: DropworksBoard;
    private readonly connection: WorkshopPlay.Dependencies['connection'];
    private readonly localOnly: boolean;
    private shownMode: WorkshopRound.Mode | undefined = undefined;
    private shownEpoch: number | undefined = undefined;
    private inkSignature: string | undefined = undefined;
    private lastMotionAtMs: number | undefined = undefined;
    private drawingProblem: string | undefined = undefined;
    /** True until the round is shown again after a pause, a version mismatch or the first connection. */
    private waiting = true;

    constructor(dependencies: WorkshopPlay.Dependencies) {
        this.board = dependencies.board;
        this.connection = dependencies.connection;
        this.localOnly = dependencies.localOnly;
    }

    canDraw(): boolean {
        const state = this.connection.getState();
        const action = this.connection.input.pending?.kind;
        const own = this.connection.own;
        return !this.waiting && (action === undefined || isStrokeOrdered(action)) && state?.mode === 'drawing' &&
            state.players.includes(own) && !state.ready.includes(own);
    }

    beginStroke(): DrawingInput.Reservation | undefined {
        const { board, connection } = this;
        const undoing = connection.input.pending?.kind === 'undo' ? 1 : 0;
        if (board.getStrokes().length + board.input.pending.size - undoing >= MAX_SHAPES) {
            board.page.status.textContent = BOARD_FULL_MESSAGE;
            return undefined;
        }
        this.drawingProblem = undefined;
        return connection.input.beginStroke();
    }

    previewStroke(_board: DropworksBoard, stroke: BoardStroke): void {
        this.connection.sendPreview(toDrawingInk(stroke));
    }

    finishStroke(_board: DropworksBoard, stroke: BoardStroke | undefined, reservation: DrawingInput.Reservation): void {
        const strokeId = reservation.strokeId;
        if (strokeId === undefined) {
            return;
        }
        if (stroke === undefined) {
            void this.connection.input.endStroke(null, strokeId);
        }
        else {
            this.board.page.status.textContent = this.readDrawingStatus();
            void this.connection.input.endStroke(toDrawingInk(stroke), strokeId).finally(() =>
                this.confirmStroke(strokeId)
            );
        }
        this.connection.sendPreview(null);
        this.board.refresh(false);
    }

    /** The host streams its drop at the motion cadence; the frame that ends it finishes the round. */
    showFrame(_board: DropworksBoard, world: ChallengeWorld, nowMs: number): void {
        const lastAtMs = this.lastMotionAtMs;
        const due = lastAtMs === undefined || isCadenceDue({
            boundaryAtMs: computeCadenceBoundaryAtMs({ lastAtMs, cadenceMs: MOTION_CADENCE_MS }),
            cadenceMs: MOTION_CADENCE_MS,
            nowMs
        });
        if (due || world.result) {
            this.lastMotionAtMs = nowMs;
            this.connection.advance(toWorldMotion(world), world.result);
        }
    }

    /** The host's finished round, not the local simulation, ends a shared drop. */
    finishDrop(): void {}

    undo(): void {
        void this.connection.act({ kind: 'undo' });
    }

    toggleDrop(): void {
        if (this.connection.getState()?.mode === 'drawing') {
            void this.connection.act({ kind: 'ready' });
        }
        else {
            void this.changeAttempt({ kind: 'edit' });
        }
    }

    chooseBoard(_board: DropworksBoard, key: string): void {
        void this.changeAttempt({ kind: 'board', board: key });
    }

    readResult(): string {
        return this.connection.getState()?.result ?? '';
    }

    showControls(): void {
        const { board, connection } = this;
        const { page, input } = board;
        const state = connection.getState();
        const own = connection.own;
        const busy = connection.input.pending !== null || input.isDrawing();
        const editing = state?.mode === 'drawing';
        const ready = state?.ready.includes(own) ?? false;
        const isHost = connection.isHost();
        page.drop.textContent = editing
            ? (ready ? 'Keep drawing' : 'Ready to drop')
            : (isHost ? 'Edit & retry' : 'Waiting for host');
        page.drop.disabled = this.waiting || state === undefined || !state.players.includes(own) || busy ||
            (editing ? !ready && board.getStrokes().length === 0 : !isHost);
        page.undo.disabled = !this.canDraw() || busy ||
            !(state?.strokes.some((stroke) => stroke.owner === connection.principalId) ?? false);
        page.drawing.setAttribute('aria-busy', String(connection.input.pending !== null));
    }

    /** Shows the board while the seat waits for the room's first round. */
    showEntered(): void {
        const page = this.board.page;
        this.board.player.clear();
        page.roomStatus.textContent = 'Waiting for the shared board…';
        this.showHostControls();
        this.board.refresh(false);
    }

    state(state: WorkshopRole.State, changed: boolean): void {
        const recovered = this.waiting;
        this.waiting = false;
        this.showRoom(state);
        if (!changed && !recovered) {
            return;
        }
        this.followRound(state);
        this.dropConfirmedStrokes(state);
        const changedInk = this.showInk(state);
        const world = this.board.player.world;
        if (
            state.mode === 'running' && this.connection.isHost() &&
            (world === undefined || (recovered && world.result !== ''))
        ) {
            this.lastMotionAtMs = undefined;
            this.board.startDrop();
        }
        this.shownMode = state.mode;
        this.shownEpoch = state.epoch;
        this.showPhase(state);
        this.board.refresh(changedInk);
    }

    authority(isHost: boolean): void {
        const { board } = this;
        board.player.clear();
        board.input.reset();
        board.showMotion(null);
        this.shownEpoch = undefined;
        this.shownMode = undefined;
        board.page.roomStatus.textContent = isHost
            ? 'Restoring the shared board as host…'
            : 'Connecting to the workshop host…';
        board.page.challenge.disabled = true;
        board.page.surprise.disabled = true;
        board.refresh(false);
    }

    problem(message: string, strokeId: string | undefined): void {
        const { board } = this;
        this.drawingProblem = strokeId === undefined ? message : 'Shape not confirmed. ' + message;
        if (strokeId !== undefined && board.input.getReservation()?.strokeId === strokeId) {
            board.input.clearPointer();
            board.input.paint();
            this.connection.sendPreview(null);
        }
        board.page.status.textContent = this.drawingProblem;
        board.refresh(false);
    }

    incompatible(): void {
        this.waiting = true;
        this.board.page.roomStatus.textContent = 'Reload to join this workshop version.';
        this.board.refresh(false);
    }

    preview(sender: string, stroke: DrawingInk | null): void {
        this.board.input.showPeer(sender, stroke === null ? undefined : toBoardStroke(stroke));
    }

    motion(motion: WorldMotion): void {
        this.board.showMotion(motion);
    }

    waitingForHost(): void {
        const { board } = this;
        this.waiting = true;
        board.page.challenge.disabled = true;
        board.page.surprise.disabled = true;
        if (board.input.pending.size > 0) {
            this.drawingProblem = 'Drawing interrupted. Checking the board for your shape.';
            board.page.status.textContent = this.drawingProblem;
            board.input.pending.clear();
        }
        board.input.reset();
        board.page.roomStatus.textContent = 'Waiting for the host to reconnect…';
        board.refresh(false);
    }

    /** A board change or edit-and-retry pauses the running drop until the host answers. */
    private async changeAttempt(action: WorkshopConnection.Action): Promise<void> {
        if (this.connection.input.pending !== null || !this.connection.isConnected()) {
            return;
        }
        const player = this.board.player;
        const running = player.world;
        player.pause();
        try {
            await this.connection.act(action);
        }
        finally {
            if (running !== undefined && player.world === running && !running.result) {
                player.resume();
            }
        }
    }

    /** A confirmed stroke leaves the overlay once the round shows it. */
    private confirmStroke(strokeId: string): void {
        const input = this.board.input;
        if (!input.pending.delete(strokeId)) {
            return;
        }
        input.paint();
        const state = this.connection.getState();
        if (!this.waiting && state !== undefined) {
            this.state(state, true);
        }
    }

    private showHostControls(): void {
        const page = this.board.page;
        const isHost = this.connection.isHost();
        page.challenge.disabled = !isHost;
        page.surprise.disabled = !isHost;
        page.surprise.title = isHost ? '' : 'The host chooses the next challenge.';
    }

    private showRoom(state: WorkshopRole.State): void {
        const isHost = this.connection.isHost();
        this.showHostControls();
        let note = state.players.length + '/4 players · ' + state.ready.length + ' ready' +
            (isHost ? ' · You host' : '') + (this.localOnly ? ' · This computer only' : '');
        if (isHost && this.connection.hasIncompatiblePeers()) {
            note += ' · Ask the player with an older version to reload.';
        }
        this.board.page.roomStatus.textContent = note;
    }

    /** A new attempt, or a return to drawing, shows the round's board from its start. */
    private followRound(state: WorkshopRole.State): void {
        if (this.shownEpoch === state.epoch && this.shownMode === state.mode) {
            return;
        }
        const board = this.board;
        board.input.reset();
        board.showMotion(null);
        if (state.mode === 'drawing' || this.shownEpoch !== state.epoch) {
            board.player.clear();
            board.selectChallenge(state.board);
            this.inkSignature = undefined;
        }
    }

    private dropConfirmedStrokes(state: WorkshopRole.State): void {
        const input = this.board.input;
        if (input.pending.size === 0) {
            return;
        }
        for (const stroke of state.strokes) {
            input.pending.delete(stroke.strokeId);
        }
        input.paint();
    }

    /** Shows the round's confirmed ink; answers whether it changed. */
    private showInk(state: WorkshopRole.State): boolean {
        const signature = JSON.stringify(state.strokes);
        const changed = signature !== this.inkSignature;
        if (changed) {
            this.board.replaceStrokes(state.strokes.map((stroke) => toBoardStroke(stroke)));
        }
        this.inkSignature = signature;
        return changed;
    }

    private showPhase(state: WorkshopRole.State): void {
        const page = this.board.page;
        page.phase.textContent = PHASE_TEXT[state.mode];
        page.outcome.hidden = state.mode !== 'finished';
        if (state.mode === 'finished') {
            page.outcome.textContent = this.board.getChallenge().results[state.result];
            if (this.connection.isHost()) {
                this.board.showMotion(this.connection.getFinishedMotion());
            }
        }
        page.status.textContent = state.mode === 'drawing'
            ? this.readDrawingStatus()
            : state.mode === 'running'
            ? 'The host is running the shared drop.'
            : 'The host can reopen the board to try again.';
    }

    private readDrawingStatus(): string {
        const pending = this.board.input.pending.size;
        if (this.drawingProblem !== undefined) {
            return this.drawingProblem;
        }
        if (pending > 1) {
            return 'Confirming ' + pending + ' shapes…';
        }
        if (pending === 1) {
            return 'Confirming your shape…';
        }
        if (this.connection.input.pending?.kind === 'undo') {
            return 'Confirming undo…';
        }
        return 'Draw anywhere. The shapes drop when everyone is ready.';
    }
}
