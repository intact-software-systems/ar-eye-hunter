import type { SetupProps } from '../game-setup.tsx';
import { PartySetup } from '../party/party-setup.tsx';
import { ChineseCheckersBoard } from './chinese-checkers-board.tsx';
import { chineseCheckers } from './chinese-checkers.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function ChineseCheckersGame(props: SetupProps) {
    return (
        <PartySetup
            {...props}
            definition={chineseCheckers}
            Board={ChineseCheckersBoard}
            createWorker={createWorker}
            Help={ChineseCheckersHelp}
        />
    );
}

export function ChineseCheckersHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Coral starts. Race all ten marbles into the opposite triangle, marked with a bright border. Select a
                marble, then choose a highlighted destination.
            </p>
            <p>
                Step to a neighbouring empty hole or hop over a single marble of any colour. Chain hops in any direction
                by choosing the final landing. Hops never capture.
            </p>
            <p>
                You may cross other camps but only stop in the centre, your starting camp or your goal. Marbles in the
                goal must stay there. A move ending on a rival in your goal trades places with it, even when moving
                within the goal.
            </p>
            <p>Players without a legal move pass automatically. If nobody can move, the game is a draw.</p>
        </details>
    );
}
