import type { SetupProps } from '../game-setup.tsx';
import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { PartySetup } from '../party/party-setup.tsx';
import { WordFerriesBoard, WordList } from './word-ferries-board.tsx';
import { wordFerries } from './word-ferries.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function WordFerriesGame(props: SetupProps) {
    return (
        <PartySetup
            {...props}
            definition={wordFerries}
            Board={WordFerriesBoard}
            createWorker={createWorker}
            Help={WordFerriesHelp}
        />
    );
}

export function FriendMatch(props: FriendMatchProps) {
    return <PartyMatch {...props} definition={wordFerries} Board={WordFerriesBoard} />;
}

export function WordFerriesHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Red sails first. Each of the six crossings gives you eight private letters. Deliver one word from the
                English list using each tile at most once. There are no wildcards. Pass to earn zero.
            </p>
            <p>
                Each port requires its marked vowel and at least three letters on the first three crossings, four on the
                last three. Earn one point per letter. At Anchor Bay, OAR earns three and ANCHOR earns six if your cargo
                contains those letters.
            </p>
            <p>
                Tap tiles or type A–Z in either case. Surrounding spaces are ignored. Accents, punctuation and spaces
                inside a word are not accepted. Your delivery becomes public. After everyone plays, sail to the next
                port. Highest total wins and tied leaders draw.
            </p>
            <WordList />
        </details>
    );
}
