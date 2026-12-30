import { GameSetup, type SetupProps } from '../game-setup.tsx';
import { BackgammonBoard } from './backgammon-board.tsx';
import { backgammon, colours } from './backgammon.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function BackgammonGame(props: SetupProps) {
    return (
        <GameSetup
            {...props}
            Board={BackgammonBoard}
            Help={BackgammonHelp}
            rules={backgammon}
            colours={colours}
            createWorker={createWorker}
        />
    );
}

export function BackgammonHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Race all 15 checkers home. Ivory moves toward point 1 and Onyx toward 24. Dice roll automatically. Each
                player rolls one die to start. The higher roll plays both dice, with ties rerolled.
            </p>
            <p>
                Choose a checker, then a highlighted destination for one die. Play as many dice as possible. If only one
                can be played, use the higher one if possible. Doubles give four moves. The last move submits your turn.
            </p>
            <p>
                Two opposing checkers block a point. Landing on a lone opponent sends it to the bar. Re-enter from the
                bar into your opponent’s home before moving other checkers.
            </p>
            <p>
                Once all your remaining checkers are in the last six points, bear them off with an exact roll or use a
                larger die on the farthest checker. First to bear off all 15 wins one point.
            </p>
            <p>
                If your opponent has borne off none, win two points for a gammon, or three for a backgammon if they
                still have a checker on the bar or in your home.
            </p>
        </details>
    );
}
