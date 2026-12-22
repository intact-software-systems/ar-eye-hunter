import { GameSetup, type SetupProps } from '../game-setup.tsx';
import { HnefataflBoard } from './hnefatafl-board.tsx';
import { colours, hnefatafl } from './hnefatafl.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function HnefataflGame(props: SetupProps) {
    return (
        <GameSetup
            {...props}
            Board={HnefataflBoard}
            Help={HnefataflHelp}
            rules={hnefatafl}
            colours={colours}
            createWorker={createWorker}
        />
    );
}

export function HnefataflHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                In Copenhagen Hnefatafl, dark attackers move first. The ivory defenders must get their red and gold king
                to a corner. Attackers win by surrounding the king on four sides, or three beside the throne. The king
                is safe on the edge.
            </p>
            <p>
                Choose a piece and slide it any distance in a straight line along a row or column. Only the king can
                stop on the central throne or a corner. Anyone can cross the empty throne.
            </p>
            <p>
                Trap an enemy between your moving piece and a friendly piece to capture it. The king can help. A corner
                or empty throne can act as the second piece. Moving into a gap is safe.
            </p>
            <p>
                For a shieldwall, enclose at least two enemies along an edge, blocking every inward square and both
                ends. A corner can close one end. The king survives a shieldwall.
            </p>
            <p>
                Attackers also win by encircling all defenders and the king, or if a position occurs three times with
                the same side to move. Defenders win by forming an exit fort around a mobile edge king with no attackers
                inside and every guard protected in both directions.
            </p>
            <p>A side unable to move loses. At this table, a lone king against one attacker is a draw.</p>
        </details>
    );
}
