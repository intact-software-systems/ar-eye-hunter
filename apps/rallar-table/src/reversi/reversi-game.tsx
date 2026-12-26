import { GameSetup, type SetupProps } from '../game-setup.tsx';
import { ReversiBoard } from './reversi-board.tsx';
import { colours, reversi } from './reversi.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function ReversiGame(props: SetupProps) {
    return (
        <GameSetup
            {...props}
            Board={ReversiBoard}
            Help={ReversiHelp}
            rules={reversi}
            colours={colours}
            createWorker={createWorker}
        />
    );
}

export function ReversiHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Black starts. Place a disc on a marked square to trap a line of opposing discs between two of yours.
                Every trapped line flips to your colour, including diagonals.
            </p>
            <p>
                If you have no legal move, your turn passes automatically. When neither side can move, the player with
                more discs wins. Equal scores mean a draw.
            </p>
        </details>
    );
}
