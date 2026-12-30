import type { SetupProps } from '../game-setup.tsx';
import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { PartySetup } from '../party/party-setup.tsx';
import MistPatrolWorker from './computer.worker.ts?worker&inline';
import { MistPatrolBoard } from './mist-patrol-board.tsx';
import { mistPatrol } from './mist-patrol.ts';

function createWorker() {
    return new MistPatrolWorker();
}

export function MistPatrolGame(props: SetupProps) {
    return (
        <PartySetup
            {...props}
            definition={mistPatrol}
            Board={MistPatrolBoard}
            createWorker={createWorker}
            Help={MistPatrolHelp}
        />
    );
}

export function FriendMatch(props: FriendMatchProps) {
    return <PartyMatch {...props} definition={mistPatrol} Board={MistPatrolBoard} />;
}

export function MistPatrolHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Red starts on row 1, Blue on row 5. Cycle through six private formations to place a Lark, Reed and Tide.
                Deploy once. Your rival sees only question marks.
            </p>
            <p>
                Choose a unit by tap, Space or Enter. Step one square up, down, left or right. Or choose Scout to expose
                a rival within two steps, even through other units. The scout stays put. An open circle marks a private
                identity and a filled circle marks one everyone knows.
            </p>
            <p>
                Step onto a rival to reveal both. Lark beats Reed, Reed beats Tide and Tide beats Lark. The winner stays
                on the target. Matching units both leave unless defending a beacon, where the defender stays.
            </p>
            <p>
                Hold both gold beacons at A3 and C3 until your next turn. You also win by leaving your opponent without
                units. If neither side has two units left, or after 20 rounds without a winner, draw.
            </p>
        </details>
    );
}
