import type { SetupProps } from '../game-setup.tsx';
import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { PartySetup } from '../party/party-setup.tsx';
import { RidgeLinesBoard } from './ridge-lines-board.tsx';
import { ridgeLines } from './ridge-lines.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function RidgeLinesGame(props: SetupProps) {
    return (
        <PartySetup
            {...props}
            definition={ridgeLines}
            Board={RidgeLinesBoard}
            createWorker={createWorker}
            Help={RidgeLinesHelp}
        />
    );
}

export function FriendMatch(props: FriendMatchProps) {
    return <PartyMatch {...props} definition={ridgeLines} Board={RidgeLinesBoard} />;
}

export function RidgeLinesHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Hold the three peaks. Red starts. Send one or two supply to your protected camp, a connected post or a
                neighbour along a trail. Tap a site or choose it from Site list. Review the map and projected points,
                then choose Send order. Unspent supply expires.
            </p>
            <p>
                Supply adds to your strength. At a rival post, subtract the weaker force from the stronger. Equal forces
                leave it empty. No one can attack a camp. A broken trail cuts off posts until you reconnect.
            </p>
            <p>
                ⛺ Camp → Pine pass → ▲ Snow ridge. This chain earns one point at the end of each round while you hold
                all three. A dashed trail marks a link without a supply line. Letters show the owner and numbers show
                strength.
            </p>
            <p>
                Everyone acts once per round. The opening player rotates one seat each round, so in a duel the last
                player starts the next round. After eight rounds the highest total wins. Tied leaders draw.
            </p>
        </details>
    );
}
