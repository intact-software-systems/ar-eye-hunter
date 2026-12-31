import type { SetupProps } from '../game-setup.tsx';
import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { PartySetup } from '../party/party-setup.tsx';
import { LanternCaseBoard } from './lantern-case-board.tsx';
import { lanternCase } from './lantern-case.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function LanternCaseGame(props: SetupProps) {
    return (
        <PartySetup
            {...props}
            definition={lanternCase}
            Board={LanternCaseBoard}
            createWorker={createWorker}
            Help={LanternCaseHelp}
        />
    );
}

export function FriendMatch(props: FriendMatchProps) {
    return <PartyMatch {...props} definition={lanternCase} Board={LanternCaseBoard} />;
}

export function LanternCaseHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Three travellers took three relics to different places at dusk. Which traveller returned the lost
                lantern, where did they return it, and which relic did they carry?
            </p>
            <p>
                Red starts. Inspect one new private lead per turn or seal a final answer. Everyone can inspect the same
                six leads. Roster, log and marks link the three journeys. The other leads rule out a witness, place or
                relic.
            </p>
            <p>
                For example, if the roster says Jun → Mill and the log says Mill → Bell, excluding Bell rules out Jun
                and the Mill too. Only one complete journey fits all six leads.
            </p>
            <p>
                Select one answer on each row, then choose Seal conclusion. After six leads you must seal. Wait for
                everyone to finish. The correct answer with fewest inspections wins. Four leads beat five. Equal best
                answers or no correct answer draw.
            </p>
        </details>
    );
}
