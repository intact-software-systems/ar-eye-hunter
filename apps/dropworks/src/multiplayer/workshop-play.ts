import { computeCadenceBoundaryAtMs, isCadenceDue } from '@shared/resilience/timing/cadence.ts';
import { isOneLine, penHolder } from '../challenges/one-line.ts';

import type { DrawingInput } from '../board/drawing-input.ts';
import type { DropworksBoard } from '../board/dropworks-board.ts';
import { BOARD_FULL_MESSAGE } from '../board/solo-play.ts';
import { toWorldMotion } from '../challenges/challenge-world.ts';
import type { ChallengeWorld } from '../challenges/challenge-world.ts';
import { MAX_SHAPES, toDrawingInk } from '../drawing/ink.ts';
import type { BoardStroke } from '../drawing/ink.ts';
import type { WorkshopConnection } from './workshop-connection.ts';
import { isStrokeOrdered } from './workshop-input.ts';
import type { WorkshopView } from './workshop-view.ts';

export namespace WorkshopPlay {
    export interface Dependencies {
        readonly connection: Pick<
            WorkshopConnection,
            | 'own'
            | 'principalId'
            | 'input'
            | 'getState'
            | 'getRound'
            | 'isHost'
            | 'isConnected'
            | 'act'
            | 'sendPreview'
            | 'advance'
        >;
        readonly view: Pick<
            WorkshopView,
            'isWaiting' | 'canShowDrawingHint' | 'clearProblem' | 'showDrawingStatus' | 'confirmStroke'
        >;
    }
}

/** The host streams its running drop at most this often; the frame with the result always goes. */
const MOTION_CADENCE_MS = 85;

/** The board's controls in a shared workshop: they ask the room's host, whose round decides what the board shows. */
export class WorkshopPlay implements DropworksBoard.Play {
    private readonly connection: WorkshopPlay.Dependencies['connection'];
    private readonly view: WorkshopPlay.Dependencies['view'];
    /** The drop the host streams, and when it last sent one of its frames. */
    private streamed: { readonly world: ChallengeWorld; readonly atMs: number; } | undefined = undefined;

    constructor(dependencies: WorkshopPlay.Dependencies) {
        this.connection = dependencies.connection;
        this.view = dependencies.view;
    }

    canDraw(): boolean {
        const state = this.connection.getState();
        const action = this.connection.input.pending?.kind;
        const own = this.connection.own;
        return !this.view.isWaiting() && (action === undefined || isStrokeOrdered(action)) &&
            state?.mode === 'drawing' && (!isOneLine(state.board) || penHolder(state.players, state.epoch) === own) &&
            state.players.includes(own) && !state.ready.includes(own);
    }

    beginStroke(board: DropworksBoard): DrawingInput.Reservation | undefined {
        const input = this.connection.input;
        const undoing = input.pending?.kind === 'undo' ? 1 : 0;
        if (
            board.getStrokes().length + board.input.pending.size - undoing >=
                (isOneLine(board.boardKey) ? 1 : MAX_SHAPES)
        ) {
            board.page.status.textContent = isOneLine(board.boardKey)
                ? 'One line per attempt. Undo to redraw.'
                : BOARD_FULL_MESSAGE;
            return undefined;
        }
        this.view.clearProblem();
        return input.beginStroke();
    }

    previewStroke(stroke: BoardStroke): void {
        this.connection.sendPreview(toDrawingInk(stroke));
    }

    finishStroke(board: DropworksBoard, stroke: BoardStroke | undefined, reservation: DrawingInput.Reservation): void {
        const strokeId = reservation.strokeId;
        if (strokeId === undefined) {
            return;
        }
        const input = this.connection.input;
        if (stroke === undefined) {
            void input.endStroke(null, strokeId);
        }
        else {
            this.view.showDrawingStatus(input.pending?.kind === 'undo');
            void input.endStroke(toDrawingInk(stroke), strokeId).finally(() =>
                this.view.confirmStroke(strokeId, this.connection.getRound())
            );
        }
        this.connection.sendPreview(null);
        board.refresh(false);
    }

    /** The host streams its drop at the motion cadence; the frame that ends it finishes the round. */
    showFrame(world: ChallengeWorld, nowMs: number): void {
        const last = this.streamed?.world === world ? this.streamed : undefined;
        const due = last === undefined || isCadenceDue({
            boundaryAtMs: computeCadenceBoundaryAtMs({ lastAtMs: last.atMs, cadenceMs: MOTION_CADENCE_MS }),
            cadenceMs: MOTION_CADENCE_MS,
            nowMs
        });
        if (due || world.result) {
            this.streamed = { world, atMs: nowMs };
            this.connection.advance(toWorldMotion(world), world.result);
        }
    }

    /** The host's finished round, not the local simulation, ends a shared drop. */
    finishDrop(): void {}

    undo(): void {
        void this.connection.act({ kind: 'undo' });
    }

    toggleDrop(board: DropworksBoard): void {
        if (this.connection.getState()?.mode === 'drawing') {
            void this.connection.act({ kind: 'ready' });
        }
        else {
            void this.changeAttempt(board, { kind: 'edit' });
        }
    }

    chooseBoard(board: DropworksBoard, key: string): void {
        void this.changeAttempt(board, { kind: 'board', board: key });
    }

    getResult(): string {
        return this.connection.getState()?.result ?? '';
    }

    showControls(board: DropworksBoard): void {
        const { connection } = this;
        const { page, input } = board;
        const state = connection.getState();
        const own = connection.own;
        const busy = connection.input.pending !== null || input.isDrawing();
        const editing = state?.mode === 'drawing';
        const ready = state?.ready.includes(own) ?? false;
        const isHost = connection.isHost();
        page.drop.textContent = editing
            ? (ready ? 'Keep drawing' : 'Ready to drop')
            : (isHost ? (isOneLine(board.boardKey) ? 'Retry' : 'Edit & retry') : 'Waiting for host');
        const canAct = !this.view.isWaiting() && !busy && state !== undefined && state.players.includes(own);
        page.drop.disabled = !canAct || (editing ? !ready && board.getStrokes().length === 0 : !isHost);
        if (editing && state && !ready && isOneLine(state.board) && !busy && this.view.canShowDrawingHint()) {
            page.status.textContent = state.strokes.length
                ? 'Team line ready. Everyone can vote to drop.'
                : penHolder(state.players, state.epoch) === own
                ? 'Your turn with the pen. Draw one continuous line.'
                : 'Your teammate has the pen this attempt.';
        }
        if (editing && ready && state && this.view.canShowDrawingHint()) {
            const waiting = state.players.length - state.ready.length;
            page.status.textContent = 'You’re ready. Waiting for ' + waiting +
                (waiting === 1 ? ' player.' : ' players.');
        }
        page.undo.disabled = !canAct || !editing || ready ||
            !state.strokes.some((stroke) => stroke.owner === connection.principalId);
        page.drawing.setAttribute('aria-busy', String(connection.input.pending !== null));
    }

    /** A board change or edit-and-retry pauses the running drop until the host answers. */
    private async changeAttempt(board: DropworksBoard, action: WorkshopConnection.Action): Promise<void> {
        if (this.connection.input.pending !== null || !this.connection.isConnected()) {
            return;
        }
        const player = board.player;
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
}
