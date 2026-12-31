import { GameSetup, type SetupProps } from '../game-setup.tsx';
import { MancalaBoard } from './mancala-board.tsx';
import { colours, mancala } from './mancala.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function MancalaGame(props: SetupProps) {
    return (
        <GameSetup
            {...props}
            rules={mancala}
            colours={colours}
            Board={MancalaBoard}
            Help={MancalaHelp}
            createWorker={createWorker}
        />
    );
}

export function MancalaHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                In Kalah each player starts with six pits of four seeds. Teal goes first. Choose a pit in your row. The
                large numbers show how many seeds each pit holds.
            </p>
            <p>
                Spread the seeds one by one counterclockwise, moving right on the bottom row and left on the top row.
                Include your store and skip the other store. Finish in your store to play again.
            </p>
            <p>
                If your last seed lands in an empty pit on your side opposite a full or partly filled pit, collect that
                seed and all the seeds opposite.
            </p>
            <p>
                When either row is empty, the other player collects the seeds left on their side. The larger store wins.
                Equal totals mean a draw.
            </p>
        </details>
    );
}
