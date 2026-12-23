import { GameSetup, type SetupProps } from '../game-setup.tsx';
import { XiangqiBoard } from './xiangqi-board.tsx';
import { colours, xiangqi } from './xiangqi.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function XiangqiGame(props: SetupProps) {
    return (
        <GameSetup
            {...props}
            Board={XiangqiBoard}
            Help={XiangqiHelp}
            rules={xiangqi}
            colours={colours}
            createWorker={createWorker}
        />
    );
}

export function XiangqiHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Red starts. Select a piece to see its legal destinations. Leave the other general with no legal move to
                win, even without check.
            </p>
            <p>
                Inside the crossed palace lines, the general (G) steps straight and an advisor (A) steps diagonally. The
                generals cannot face each other along an open file.
            </p>
            <p>
                An elephant (E) moves two diagonally on its own side of the river. Its middle point must be empty. A
                horse (H) steps straight then diagonally outward. Blocking its first step stops it.
            </p>
            <p>
                A chariot (R) slides straight. A cannon (C) slides the same way but must jump exactly one piece to
                capture. A soldier (S) steps forward and may also step sideways after crossing the river.
            </p>
            <p>
                Club Xiangqi rules limit continuous checks and chases of the same unprotected piece. A lone offender
                loses. Checking takes precedence over chasing. Equal violations draw.
            </p>
            <p>
                One attacker may check or chase six times in succession, two attackers twelve times, and three or more
                eighteen times. A general or soldier cannot start a chase. An uncrossed soldier is exempt, as are equal
                exchanges.
            </p>
            <p>
                Repetition alone does not end play. Draw after 30 turns each without a capture or a forward step by a
                soldier already across the river, 120 turns each excluding checks, chases and replies to them, or 300
                turns each overall.
            </p>
        </details>
    );
}
