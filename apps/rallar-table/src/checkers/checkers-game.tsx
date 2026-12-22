import { GameSetup, type SetupProps } from '../game-setup.tsx';
import { checkersGame } from '../games.ts';
import type { TableRules } from '../table-match.ts';
import { CheckersBoard } from './checkers-board.tsx';
import { applyTurn, createPosition, type Position } from './checkers.ts';
export const checkers: TableRules<Position, readonly string[]> = {
    ...checkersGame,
    initial: () => createPosition(),
    apply: applyTurn,
    describe: (path) => path.join('–')
};
export const colours = ['Red', 'Ivory'] as const;
function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function CheckersGame(props: SetupProps) {
    return (
        <GameSetup
            {...props}
            Board={CheckersBoard}
            Help={CheckersHelp}
            rules={checkers}
            colours={colours}
            createWorker={createWorker}
        />
    );
}
export function CheckersHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Red moves first. Select a piece and move one dark square diagonally forward. If you can jump an
                opponent, you must. Finish all jumps with that piece. Choose any complete route. Reach the far edge to
                become a king and end your turn. Kings also move and jump backwards.
            </p>
            <p>
                Win by leaving your opponent no legal turn. A third identical position with the same player to move, or
                80 turns without a capture or a man moving, is a draw.
            </p>
        </details>
    );
}
