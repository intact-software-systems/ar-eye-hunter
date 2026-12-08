import { MAX_SHAPES } from '../drawing/ink.ts';
import type { BoardStroke } from '../drawing/ink.ts';
import type { DrawingInput } from './drawing-input.ts';
import type { DropworksBoard } from './dropworks-board.ts';

export const BOARD_FULL_MESSAGE = 'Board full. Drop the shapes or undo one.';

/** One player on this page: strokes are kept at once, and the drop runs and finishes here. */
export class SoloPlay implements DropworksBoard.Play {
    canDraw(board: DropworksBoard): boolean {
        return board.player.world === undefined;
    }

    beginStroke(board: DropworksBoard): DrawingInput.Reservation | undefined {
        if (board.getStrokes().length + board.input.pending.size >= MAX_SHAPES) {
            board.page.status.textContent = BOARD_FULL_MESSAGE;
            return undefined;
        }
        return { strokeId: undefined };
    }

    previewStroke(): void {}

    finishStroke(board: DropworksBoard, stroke: BoardStroke | undefined): void {
        if (stroke !== undefined) {
            board.addStroke(stroke);
            board.page.status.textContent = 'Add another stroke, or drop them all together.';
        }
        board.refresh();
    }

    showFrame(): void {}

    finishDrop(board: DropworksBoard, result: string): void {
        const page = board.page;
        page.phase.textContent = 'Drop finished';
        page.outcome.hidden = false;
        page.outcome.textContent = board.getChallenge().results[result];
        page.status.textContent = 'Edit to keep your drawings and try again.';
    }

    undo(board: DropworksBoard): void {
        board.removeLatestStroke();
        board.refresh();
        board.page.status.textContent = board.getStrokes().length > 0
            ? 'Last shape removed.'
            : 'Draw a new shape on the board.';
    }

    /** Drops the shapes, or returns to drawing with them kept. */
    toggleDrop(board: DropworksBoard): void {
        const page = board.page;
        board.player.pause();
        if (board.player.world !== undefined) {
            board.player.clear();
            page.phase.textContent = 'Drawing';
            page.drop.textContent = 'Drop shapes ↓';
            page.outcome.hidden = true;
            page.status.textContent = 'Your drawings are back. Add a stroke, undo, or drop again.';
        }
        else {
            board.startDrop();
            page.phase.textContent = 'Under way';
            page.drop.textContent = 'Edit & retry';
            page.status.textContent = 'You can return to drawing at any time.';
        }
        board.refresh();
    }

    chooseBoard(board: DropworksBoard, key: string): void {
        board.selectChallenge(key);
    }

    readResult(board: DropworksBoard): string {
        return board.player.world?.result ?? '';
    }

    showControls(board: DropworksBoard): void {
        const { page, player, input } = board;
        const strokes = board.getStrokes().length;
        page.drop.disabled = player.world === undefined && (strokes === 0 || input.isDrawing());
        page.undo.disabled = player.world !== undefined || input.isDrawing() || strokes === 0;
        page.drawing.setAttribute('aria-busy', 'false');
    }
}
