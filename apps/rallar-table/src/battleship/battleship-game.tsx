import type { SetupProps } from '../game-setup.tsx';
import { PartySetup } from '../party/party-setup.tsx';
import { BattleshipBoard } from './battleship-board.tsx';
import { battleship } from './battleship.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function BattleshipGame(props: SetupProps) {
    return (
        <PartySetup
            {...props}
            definition={battleship}
            Board={BattleshipBoard}
            createWorker={createWorker}
            Help={BattleshipHelp}
        />
    );
}

export function BattleshipHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Navy deploys first. Shuffle or choose a ship and tap its starting square. Ships run right or down. They
                can touch but cannot overlap. Deploy to lock your private fleet.
            </p>
            <p>
                After Gold deploys, Navy fires first. Take one shot each turn, even on a hit. A pearl marks a miss, a
                red pin marks a hit and a star marks the shot that sank a ship.
            </p>
            <p>Sink all five ships to win. Switch to Your fleet to inspect incoming shots at any time.</p>
        </details>
    );
}
