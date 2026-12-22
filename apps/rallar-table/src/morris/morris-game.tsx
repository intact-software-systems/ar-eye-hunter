import { GameSetup, type SetupProps } from '../game-setup.tsx';
import { MorrisBoard } from './morris-board.tsx';
import { colours, morris } from './morris.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function MorrisGame(props: SetupProps) {
    return (
        <GameSetup
            {...props}
            Board={MorrisBoard}
            Help={MorrisHelp}
            rules={morris}
            colours={colours}
            createWorker={createWorker}
        />
    );
}

export function MorrisHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Ivory starts. Take turns placing your nine stones on empty points. Line up three of your stones along
                one straight line to form a mill.
            </p>
            <p>
                Each time you form a mill, remove one opposing stone, even if you form two mills at once. Stones in
                mills are protected unless every opposing stone is in a mill.
            </p>
            <p>
                Once all stones have been placed, slide a stone along a line to a neighbouring empty point. With just
                three stones left, you can fly to any empty point.
            </p>
            <p>
                Win by leaving your opponent fewer than three stones or no legal move. A third identical position with
                the same player to move, or 100 movement turns without a capture, ends in a draw.
            </p>
        </details>
    );
}
