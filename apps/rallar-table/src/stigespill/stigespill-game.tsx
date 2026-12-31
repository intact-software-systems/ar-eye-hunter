import type { SetupProps } from '../game-setup.tsx';
import type { FriendMatchProps } from '../online/online-match.tsx';
import { PartyMatch } from '../party/party-match.tsx';
import { PartySetup } from '../party/party-setup.tsx';
import { StigespillBoard } from './stigespill-board.tsx';
import { stigespillDefinitions } from './stigespill.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

function definitionFor(id: string) {
    const game = stigespillDefinitions.find((option) => option.id === id);
    if (!game) {
        throw new Error('Unknown Stigespill variant');
    }
    return game;
}

export function setupFor(id: string) {
    const definition = definitionFor(id);
    return function StigespillGame (props: SetupProps) {
        return (
            <PartySetup
                {...props}
                definition={definition}
                Board={StigespillBoard}
                createWorker={createWorker}
                Help={StigespillHelp}
            />
        );
    };
}

export function FriendMatch(props: FriendMatchProps) {
    return <PartyMatch {...props} definition={definitionFor(props.table.game.id)} Board={StigespillBoard} />;
}

export function StigespillHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Red starts at 0. Roll once and follow the numbers. Land at the foot of a ladder to climb or the top of a
                slide to go down. Take just one ride. Any number of pawns may share a square.
            </p>
            <p>
                In Classic your pawn moves automatically. All levels have exactly the same odds with a fair six-sided
                die.
            </p>
            <p>
                In Tactical choose one of your two pawns after rolling. The level changes how the computer chooses,
                never the die.
            </p>
            <p>
                Reach 100 exactly with every pawn to win. If no pawn can move without going past 100, you stay put and
                pass automatically. From 98 you need a 2 to finish.
            </p>
        </details>
    );
}
