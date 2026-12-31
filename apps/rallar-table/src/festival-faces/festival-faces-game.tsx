import type { SetupProps } from '../game-setup.tsx';
import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { PartySetup } from '../party/party-setup.tsx';
import { FestivalFacesBoard } from './festival-faces-board.tsx';
import { festivalFaces } from './festival-faces.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function FestivalFacesGame(props: SetupProps) {
    return (
        <PartySetup
            {...props}
            definition={festivalFaces}
            Board={FestivalFacesBoard}
            createWorker={createWorker}
            Help={FestivalFacesHelp}
        />
    );
}

export function FriendMatch(props: FriendMatchProps) {
    return <PartyMatch {...props} definition={festivalFaces} Board={FestivalFacesBoard} />;
}

export function FestivalFacesHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Red starts. Study the five features on your private mask, then choose Hide mask. The preview cannot be
                reopened. Take turns looking away when sharing a screen.
            </p>
            <p>
                Tap or use Tab and Enter to put each feature on a separate square. To correct a placement, select the
                feature and choose an empty square. Submit mask to lock in all five.
            </p>
            <p>
                Everyone remembers the same mask. Each exact feature earns two points. One square up, down, left or
                right earns one. For example, two exact and three neighbouring features earn seven points. Compare
                answers when the round ends. Highest total after three rounds wins. Tied leaders draw.
            </p>
        </details>
    );
}
