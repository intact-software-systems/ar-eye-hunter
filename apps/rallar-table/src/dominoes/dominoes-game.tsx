import type { SetupProps } from '../game-setup.tsx';
import { PartySetup } from '../party/party-setup.tsx';
import { DominoesBoard } from './dominoes-board.tsx';
import { dominoes } from './dominoes.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function DominoesGame(props: SetupProps) {
    return (
        <PartySetup
            {...props}
            definition={dominoes}
            Board={DominoesBoard}
            createWorker={createWorker}
            Help={DominoesHelp}
        />
    );
}

export function DominoesHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Each player gets seven tiles from a double-six set. Ruby opens with any tile. The chain reads left to
                right, continuing on the next row.
            </p>
            <p>
                Choose a highlighted tile to match one of the two open ends. If both fit, choose left or right. If
                nothing fits, draw one tile at a time until you can play. Pass only when the stock is empty.
            </p>
            <p>
                Empty your hand to win the round. Two consecutive passes block the chain and the lower pip total wins.
                The winner earns the difference in remaining pips. Equal totals draw a blocked round.
            </p>
        </details>
    );
}
