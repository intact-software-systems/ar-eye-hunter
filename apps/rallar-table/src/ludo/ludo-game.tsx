import type { SetupProps } from '../game-setup.tsx';
import { PartySetup } from '../party/party-setup.tsx';
import { LudoBoard } from './ludo-board.tsx';
import { ludo } from './ludo.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function LudoGame(props: SetupProps) {
    return <PartySetup {...props} definition={ludo} Board={LudoBoard} createWorker={createWorker} Help={LudoHelp} />;
}

export function LudoHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Ruby starts. Dice roll automatically. Choose a pawn on the board or below it. A six lets you bring a
                pawn from your yard to your arrow or move one already out. Every six gives another roll.
            </p>
            <p>
                Race clockwise. You can jump over anyone. Land on a rival to send that pawn back to its yard. Arrows and
                stars are safe for everyone. Only these squares and the finish can hold several pawns.
            </p>
            <p>
                Use your own coloured lane to reach the centre by exact count. Pass if no pawn can move. First to bring
                all four home wins.
            </p>
        </details>
    );
}
