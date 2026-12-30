import type { SetupProps } from '../game-setup.tsx';
import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { PartySetup } from '../party/party-setup.tsx';
import SignalRunsWorker from './computer.worker.ts?worker&inline';
import { SignalRunsBoard } from './signal-runs-board.tsx';
import { signalRuns } from './signal-runs.ts';

function createWorker() {
    return new SignalRunsWorker();
}

export function SignalRunsGame(props: SetupProps) {
    return (
        <PartySetup
            {...props}
            definition={signalRuns}
            Board={SignalRunsBoard}
            createWorker={createWorker}
            Help={SignalRunsHelp}
        />
    );
}

export function FriendMatch(props: FriendMatchProps) {
    return <PartyMatch {...props} definition={signalRuns} Board={SignalRunsBoard} />;
}

export function SignalRunsHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Start with five private signals. Each line A–D has numbers 1–7, once each. Red starts. Make runs of at
                least three consecutive numbers in one colour, or groups of three or four colours with the same number.
            </p>
            <p>
                Select tiles with a tap, Space or Enter. Make a new route or add to an existing one. You may split and
                rebuild any public route. Commit the complete table with every public tile and at least one from your
                rack. Undo changes locally, or draw one tile instead.
            </p>
            <p>
                Earn two points per tile you add. Each public goal gives its first builder five extra points. Express
                needs a run of four or more, Junction needs a group and Hub needs all four colours together. A single
                build can claim several goals.
            </p>
            <p>
                Empty your rack for six more points and end the round. When the supply runs out, build or pass. A full
                circuit of passes also ends play. Highest score wins and tied leaders draw.
            </p>
        </details>
    );
}
