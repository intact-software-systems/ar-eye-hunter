import { GameSetup, type SetupProps } from '../game-setup.tsx';
import { HexBoard } from './hex-board.tsx';
import { colours, hex } from './hex.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function HexGame(props: SetupProps) {
    return (
        <GameSetup
            {...props}
            Board={HexBoard}
            Help={HexHelp}
            rules={hex}
            colours={colours}
            createWorker={createWorker}
        />
    );
}

export function HexHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Connect your two edges with a chain of stones. Red starts and connects top to bottom. Blue connects left
                to right. Stones touch along any of the six sides of a hexagon.
            </p>
            <p>
                Place a stone on an empty cell. Stones stay put, with one exception. On Blue’s first turn, choose Swap
                opening to take Red’s stone and mirror it across the diagonal from A1 to K11. Red at D6 becomes Blue at
                F4. Red then plays again.
            </p>
        </details>
    );
}
