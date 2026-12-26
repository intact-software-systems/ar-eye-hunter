import type { SetupProps } from '../game-setup.tsx';
import { PartySetup } from '../party/party-setup.tsx';
import { GoBoard } from './go-board.tsx';
import { definitionFor } from './go.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function setupFor(id: string) {
    const definition = definitionFor(id);
    return function GoGame (props: SetupProps) {
        return (
            <PartySetup {...props} definition={definition} Board={GoBoard} createWorker={createWorker} Help={GoHelp} />
        );
    };
}

export function GoHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Black starts. Place a stone on an empty intersection or pass. Use the arrow keys to explore the board
                and Enter to play. The red ring shows the latest stone.
            </p>
            <p>
                Friendly stones connect along lines. Each empty point next to a group is a liberty. Take its last
                liberty to capture the whole group. Your move must leave your own group a liberty after captures.
                Positional superko forbids recreating any earlier board by placing a stone.
            </p>
            <p>
                Two consecutive passes open scoring. Take turns tapping groups to mark them dead or restore them. Two
                players must agree to the same score in succession. Resume play to dispute it and move first with all
                marks cleared. The computer asks you to capture its stones on the board.
            </p>
            <p>
                Each live stone and empty point surrounded only by your colour counts one. Remove agreed dead groups
                before counting. Shared regions are neutral. White receives 7.5 komi for playing second. On a 9×9 board,
                Black 40 against White 34 plus 7.5 gives White a 1.5 point win with 7 neutral points.
            </p>
        </details>
    );
}
