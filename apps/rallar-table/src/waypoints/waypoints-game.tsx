import type { SetupProps } from '../game-setup.tsx';
import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { PartySetup } from '../party/party-setup.tsx';
import { WaypointsBoard } from './waypoints-board.tsx';
import { waypoints } from './waypoints.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function WaypointsGame(props: SetupProps) {
    return (
        <PartySetup
            {...props}
            definition={waypoints}
            Board={WaypointsBoard}
            createWorker={createWorker}
            Help={WaypointsHelp}
        />
    );
}

export function FriendMatch(props: FriendMatchProps) {
    return <PartyMatch {...props} definition={waypoints} Board={WaypointsBoard} />;
}

export function WaypointsHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Take one trip a day for eight days. Red starts. You have five hours to spend. Rest at the inn to regain
                three hours, even if you have time left.
            </p>
            <p>
                Visit the Forest, Quarry or Coast to gain one Timber, Stone or Sail skill and one point. Each visit
                costs an hour. Tap a destination or use Tab and Enter to travel immediately.
            </p>
            <p>
                Spend two hours to contribute to a project. Skills stay with you. Forest → Quarry → Bridge earns seven
                points if you build first. Later builders earn three for each contribution instead of five. The Beacon
                needs Stone and Sail. The Pier needs Sail and Timber.
            </p>
            <p>
                Complete your secret skill goal for six more points on arrival. Goals are revealed after day eight.
                Highest score wins. Tied leaders draw.
            </p>
        </details>
    );
}
