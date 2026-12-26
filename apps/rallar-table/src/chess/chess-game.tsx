import { GameSetup, type SetupProps } from '../game-setup.tsx';
import { ChessBoard } from './chess-board.tsx';
import { chess, colours } from './chess.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function ChessGame(props: SetupProps) {
    return (
        <GameSetup
            {...props}
            Board={ChessBoard}
            Help={ChessHelp}
            rules={chess}
            colours={colours}
            createWorker={createWorker}
        />
    );
}

export function ChessHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                White starts. Select a piece, then a marked destination. Win by checking the other king so it cannot
                escape.
            </p>
            <p>
                Rooks slide straight, bishops diagonally and queens both ways. Knights jump in an L. Kings move one
                square. To castle, select the king and move it two squares toward an unmoved rook. The king must be
                unmoved, the path clear and the king cannot start, cross or finish in check.
            </p>
            <p>
                Pawns advance one square, or two on their first move, and capture diagonally. Immediately after an
                opposing pawn advances two squares past yours, you may capture it on the square it crossed. Choose a
                queen, rook, bishop or knight on reaching the far rank.
            </p>
            <p>
                Stalemate and insufficient material draw the game. This untimed table also draws automatically on the
                third occurrence of a position or after 50 moves each without a pawn move or capture.
            </p>
            <a href="/chess-license.txt" target="_blank" rel="noreferrer">chess.js licence</a>
        </details>
    );
}
