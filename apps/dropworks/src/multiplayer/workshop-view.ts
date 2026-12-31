import type { PageReloadAtSafePoint } from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';

import type { BoardPage } from '../board/board-page.ts';
import type { DrawingInput } from '../board/drawing-input.ts';
import type { DropSimulation } from '../board/drop-simulation.ts';
import type { DropworksBoard } from '../board/dropworks-board.ts';
import type { WorldMotion } from '../challenges/challenge-world.ts';
import { toBoardStroke } from '../drawing/ink.ts';
import type { DrawingInk } from '../drawing/ink.ts';
import type { WorkshopConnection } from './workshop-connection.ts';
import type { WorkshopRole } from './workshop-role.ts';
import type { WorkshopRound } from './workshop-round.ts';

export namespace WorkshopView {
    /** What the view reads and changes of the board. */
    export interface Board extends
        Pick<
            DropworksBoard,
            | 'refresh'
            | 'startDrop'
            | 'showMotion'
            | 'selectChallenge'
            | 'replaceStrokes'
            | 'showComicResult'
            | 'getChallenge'
        > {
        readonly page: Pick<
            BoardPage,
            | 'roomStatus'
            | 'challenge'
            | 'shuffleRelay'
            | 'previousBoard'
            | 'nextBoard'
            | 'difficulty'
            | 'surprise'
            | 'sharing'
            | 'phase'
            | 'outcome'
            | 'status'
        >;
        readonly player: Pick<DropSimulation, 'world' | 'clear'>;
        readonly input: Pick<
            DrawingInput,
            'pending' | 'paint' | 'reset' | 'getReservation' | 'clearPointer' | 'showPeer'
        >;
    }

    export interface Dependencies {
        readonly board: Board;
        /** The room serves only this computer's loopback address. */
        readonly localOnly: boolean;
        /**
         * Told at each round shown, at each wait for one, and at a version the seat cannot join, whether it may reload;
         * reloads a signalled seat at the attempt that follows a finished round.
         */
        readonly pageReload: PageReloadAtSafePoint;
    }
}

/** A problem about something tried again ends once a new round shows and nothing the seat drew waits to be saved. */
interface ShownProblem extends Pick<WorkshopConnection.Problem, 'isRetried'> {
    readonly text: string;
}

const PHASE_TEXT: Readonly<Record<WorkshopRound.Mode, string>> = {
    drawing: 'Drawing',
    running: 'Under way',
    finished: 'Drop finished'
};

const WAITING_TEXT: Readonly<Record<WorkshopConnection.Missing, string>> = {
    connection: 'No connection to the room right now. Still trying to connect you…',
    host: 'Waiting for the host to reconnect…'
};

/** What the board shows of a shared workshop: the room's round, the seat's problems and the other players' strokes. */
export class WorkshopView implements WorkshopConnection.Events {
    private readonly board: WorkshopView.Board;
    private readonly localOnly: boolean;
    private readonly pageReload: PageReloadAtSafePoint;
    private isHost = false;
    private shownMode: WorkshopRound.Mode | undefined = undefined;
    private shownEpoch: number | undefined = undefined;
    private inkSignature: string | undefined = undefined;
    private drawingProblem: ShownProblem | undefined = undefined;
    /** True until the round is shown again after a pause, a version mismatch or the first connection. */
    private waiting = true;
    private missing: WorkshopConnection.Missing = 'host';
    private seatEnded = false;

    constructor(dependencies: WorkshopView.Dependencies) {
        this.board = dependencies.board;
        this.localOnly = dependencies.localOnly;
        this.pageReload = dependencies.pageReload;
    }

    isWaiting(): boolean {
        return this.waiting;
    }

    /** What a player who cannot act now reads on the drop button. */
    getHostWaitText(): string {
        if (this.seatEnded) {
            return 'Seat ended';
        }
        return this.waiting && this.missing === 'connection' ? 'Reconnecting' : 'Waiting for host';
    }

    canShowDrawingHint(): boolean {
        return !this.waiting && this.drawingProblem === undefined && this.board.input.pending.size === 0;
    }

    /** A new stroke starts without the problem the last one showed. */
    clearProblem(): void {
        this.drawingProblem = undefined;
    }

    /** Shows the board while the seat waits for the room's first round. */
    showEntered(): void {
        // A seat waiting for its round knows neither the strokes nor the drop a reload would drop.
        this.pageReload.reloadIfSafe(false);
        const page = this.board.page;
        this.board.player.clear();
        page.roomStatus.textContent = 'Waiting for the shared board…';
        this.showHostControls();
        this.board.refresh(false);
    }

    showRound(round: WorkshopConnection.Round, changed: boolean): void {
        const { state } = round;
        const recovered = this.waiting;
        this.waiting = false;
        this.showRoom(round);
        if (!changed && !recovered) {
            return;
        }
        this.followRound(state);
        this.showKept(round);
        const changedInk = this.showInk(state);
        const world = this.board.player.world;
        if (state.mode === 'running' && this.isHost && (world === undefined || (recovered && world.result !== ''))) {
            this.board.startDrop();
        }
        const leftResult = this.shownMode === 'finished' && this.shownEpoch !== state.epoch;
        this.shownMode = state.mode;
        this.shownEpoch = state.epoch;
        this.showPhase(round);
        this.board.refresh(changedInk);
        // A round holds the seat's unconfirmed strokes and ready vote, and its result stays until the seat leaves it
        // (D1116 Q6, Q8). The seat leaves it when its host opens the next attempt, which holds neither yet.
        this.pageReload.reloadIfSafe(false);
        if (leftResult) {
            this.pageReload.reloadIfSignalled();
        }
    }

    showAppointment(isHost: boolean): void {
        // A seat restoring its round as host, or reaching the host, does not yet know the round a reload would drop.
        this.pageReload.reloadIfSafe(false);
        const { board } = this;
        this.isHost = isHost;
        board.player.clear();
        board.input.reset();
        board.showMotion(null);
        this.shownEpoch = undefined;
        this.shownMode = undefined;
        board.page.roomStatus.textContent = isHost
            ? 'Restoring the shared board as host…'
            : 'Connecting to the workshop host…';
        board.page.challenge.disabled = true;
        board.page.shuffleRelay.disabled = true;
        board.page.previousBoard.disabled = board.page.nextBoard.disabled = board.page.difficulty.disabled = true;
        board.page.surprise.disabled = true;
        board.refresh(false);
    }

    showProblem({ message, strokeId, isRetried }: WorkshopConnection.Problem): boolean {
        const { board } = this;
        const text = strokeId === undefined ? message : 'Shape not confirmed. ' + message;
        this.drawingProblem = { text, isRetried };
        const dropped = strokeId !== undefined && board.input.getReservation()?.strokeId === strokeId;
        if (dropped) {
            board.input.clearPointer();
            board.input.paint();
        }
        board.page.status.textContent = text;
        board.refresh(false);
        return dropped;
    }

    showIncompatible(): void {
        // The seat cannot join this version and asks its player to reload.
        this.pageReload.reloadIfSafe(true);
        this.waiting = true;
        this.board.page.roomStatus.textContent = 'Reload to join this workshop version.';
        this.board.refresh(false);
    }

    showPreview(sender: string, stroke: DrawingInk | null): void {
        this.board.input.showPeer(sender, stroke === null ? undefined : toBoardStroke(stroke));
    }

    showMotion(motion: WorldMotion): void {
        this.board.showMotion(motion);
    }

    showWaiting(missing: WorkshopConnection.Missing): void {
        // The seat waits for its host to show the round again and to check the shape it last drew.
        this.pageReload.reloadIfSafe(false);
        const { board } = this;
        this.waiting = true;
        this.missing = missing;
        board.page.challenge.disabled = true;
        board.page.shuffleRelay.disabled = true;
        board.page.previousBoard.disabled = board.page.nextBoard.disabled = board.page.difficulty.disabled = true;
        board.page.surprise.disabled = true;
        if (board.input.pending.size > 0) {
            const text = 'Drawing interrupted. Checking the board for your shape.';
            this.drawingProblem = { text, isRetried: true };
            board.page.status.textContent = text;
        }
        board.input.reset();
        board.page.roomStatus.textContent = WAITING_TEXT[missing];
        board.refresh(false);
    }

    stopWaitingForConnection(): void {
        if (this.waiting && this.missing === 'connection') {
            this.showWaiting('host');
        }
    }

    /** Follows the wait the seat's end began, whose controls stay off. */
    showSeatEnded(): void {
        const { board } = this;
        this.seatEnded = true;
        this.clearProblem();
        board.page.roomStatus.textContent = 'Your seat in this workshop has ended.';
        board.page.status.textContent = 'Go back to solo, or open a new invitation to join again.';
        board.refresh(false);
    }

    /** The drawing round's status: a problem, the shapes awaiting confirmation, or an undo awaiting the host. */
    showDrawingStatus(undoing: boolean): void {
        this.board.page.status.textContent = this.resolveDrawingStatus(undoing);
    }

    private showHostControls(): void {
        const page = this.board.page;
        page.challenge.disabled = !this.isHost;
        page.shuffleRelay.disabled = !this.isHost;
        page.previousBoard.disabled = page.nextBoard.disabled = page.difficulty.disabled = !this.isHost;
        page.surprise.disabled = !this.isHost;
        page.surprise.title = this.isHost ? '' : 'The host chooses the next challenge.';
    }

    private showRoom(round: WorkshopConnection.Round): void {
        const { state } = round;
        this.showHostControls();
        let note = state.players.length + '/4 players · ' + state.ready.length + ' ready' +
            (this.isHost ? ' · You host' : '') + (this.localOnly ? ' · This computer only' : '');
        if (this.isHost && round.hasIncompatiblePeers) {
            note += ' · Ask the player with an older version to reload.';
        }
        this.board.page.sharing.textContent = 'Players ' + state.players.length + '/4 · Invite';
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
            this.clearProblem();
            board.player.clear();
            board.selectChallenge(state.board);
            this.inkSignature = undefined;
        }
    }

    /** The overlay holds the seat's own strokes the round does not hold yet; a problem about them ends with the last. */
    private showKept({ state, kept }: WorkshopConnection.Round): void {
        const { pending } = this.board.input;
        pending.clear();
        for (const edit of kept) {
            if (edit.kind === 'finish' && !state.strokes.some((stroke) => stroke.strokeId === edit.strokeId)) {
                pending.set(edit.strokeId, toBoardStroke(edit));
            }
        }
        this.board.input.paint();
        if (kept.length === 0 && this.drawingProblem?.isRetried) {
            this.clearProblem();
        }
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

    private showPhase(round: WorkshopConnection.Round): void {
        const { state } = round;
        const page = this.board.page;
        page.phase.textContent = PHASE_TEXT[state.mode];
        page.outcome.hidden = state.mode !== 'finished';
        if (state.mode === 'finished') {
            this.board.showComicResult(state.result, round.finishedMotion);
            page.outcome.textContent = this.board.getChallenge().results[state.result];
            if (this.isHost) {
                this.board.showMotion(round.finishedMotion);
            }
        }
        page.status.textContent = state.mode === 'drawing'
            ? this.resolveDrawingStatus(round.undoing)
            : state.mode === 'running'
            ? 'The host is running the shared drop.'
            : 'The host can reopen the board to try again.';
    }

    private resolveDrawingStatus(undoing: boolean): string {
        const pending = this.board.input.pending.size;
        if (this.drawingProblem !== undefined) {
            return this.drawingProblem.text;
        }
        if (pending > 1) {
            return 'Confirming ' + pending + ' shapes…';
        }
        if (pending === 1) {
            return 'Confirming your shape…';
        }
        if (undoing) {
            return 'Confirming undo…';
        }
        return 'Draw anywhere. The shapes drop when everyone is ready.';
    }
}
