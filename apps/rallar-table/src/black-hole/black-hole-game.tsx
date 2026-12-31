import type { SetupProps } from '../game-setup.tsx';
import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { PartySetup } from '../party/party-setup.tsx';
import { BlackHoleBoard } from './black-hole-board.tsx';
import { blackHole } from './black-hole.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function BlackHoleGame(props: SetupProps) {
    return (
        <PartySetup
            {...props}
            definition={blackHole}
            Board={BlackHoleBoard}
            createWorker={createWorker}
            Help={BlackHoleHelp}
        />
    );
}

export function FriendMatch(props: FriendMatchProps) {
    return <PartyMatch {...props} definition={blackHole} Board={BlackHoleBoard} />;
}

export function BlackHoleHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Red circles start. Take turns with Blue squares to fill the triangle. Each player places 1 through 10 in
                order. Pick any empty cell to place your next number.
            </p>
            <p>
                The last empty cell becomes the black hole. Only stones touching it count. Add up your highlighted
                numbers. The lower sum wins and equal sums draw.
            </p>
            <p>
                For example, Red’s 3 and 8 make 11. Blue’s 7 and 6 make 13, so Red wins. Try to keep high numbers away
                from the gaps.
            </p>
        </details>
    );
}
