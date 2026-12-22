import { GameSetup, type SetupProps } from '../game-setup.tsx';
import { FourInARowBoard } from './four-in-a-row-board.tsx';
import { colours, fourInARow } from './four-in-a-row.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function FourInARowGame(props: SetupProps) {
    return (
        <GameSetup
            {...props}
            Board={FourInARowBoard}
            Help={FourInARowHelp}
            rules={fourInARow}
            colours={colours}
            createWorker={createWorker}
        />
    );
}

export function FourInARowHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Red starts. Choose a numbered column to drop a disc into its lowest empty space. A full column cannot
                take another disc.
            </p>
            <p>
                Line up four of your discs horizontally, vertically or diagonally to win. If the rack fills without a
                winning line, the game is a draw.
            </p>
        </details>
    );
}
