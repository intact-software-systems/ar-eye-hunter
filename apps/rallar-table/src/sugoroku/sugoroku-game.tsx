import type { SetupProps } from '../game-setup.tsx';
import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { PartySetup } from '../party/party-setup.tsx';
import SugorokuWorker from './computer.worker.ts?worker&inline';
import { SugorokuBoard } from './sugoroku-board.tsx';
import { sugoroku } from './sugoroku.ts';

function createWorker() {
    return new SugorokuWorker();
}

export function SugorokuGame(props: SetupProps) {
    return (
        <PartySetup
            {...props}
            definition={sugoroku}
            Board={SugorokuBoard}
            createWorker={createWorker}
            Help={SugorokuHelp}
        />
    );
}

export function FriendMatch(props: FriendMatchProps) {
    return <PartyMatch {...props} definition={sugoroku} Board={SugorokuBoard} />;
}

export function SugorokuHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Red starts at the port, stop 0. Roll once, then pick a route. You can change routes each turn and share
                stops. First to reach or pass Summit 24 wins.
            </p>
            <p>
                River follows the die and ignores all signs. Ridge adds two steps but stops at the next gate (8 or 16).
                Only the Ridge landing counts. A detour sends you back three stops. An inn costs your next turn.
            </p>
            <p>
                Roll 3 at the port and you can take River to 3 or Ridge to the inn at 5. Look for the dashed rings
                before choosing. Your last landing has a solid ring.
            </p>
        </details>
    );
}
