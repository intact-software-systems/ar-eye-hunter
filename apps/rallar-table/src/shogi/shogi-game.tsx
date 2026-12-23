import { GameSetup, type SetupProps } from '../game-setup.tsx';
import { ShogiBoard } from './shogi-board.tsx';
import { colours, shogi } from './shogi.ts';

function createWorker() {
    return new Worker(new URL('./computer.worker.ts', import.meta.url), { type: 'module' });
}

export function ShogiGame(props: SetupProps) {
    return (
        <GameSetup
            {...props}
            Board={ShogiBoard}
            Help={ShogiHelp}
            rules={shogi}
            colours={colours}
            createWorker={createWorker}
        />
    );
}

export function ShogiHelp() {
    return (
        <details>
            <summary>How to play</summary>
            <p>
                Sente moves first. Your pieces point away from you. Select a piece for movement hints. Trap the other
                king to win.
            </p>
            <p>
                P pawn · L lance · N knight · S silver · G gold · B bishop · R rook · K king · + promoted.<br />
                A pawn steps forward, a lance slides forward and a knight jumps two forward and one sideways. Silver
                steps diagonally or forward. Gold steps in any direction except diagonally back. A rook slides straight,
                a bishop diagonally, and a king steps in any direction.
            </p>
            <p>
                Enter, move within or leave the far three ranks to promote. Promoted rook and bishop also step like a
                king. Other promoted pieces move like gold. Gold and king never promote. Promotion is automatic if a
                piece would otherwise be stranded.
            </p>
            <p>
                Captured pieces join your hand unpromoted. Select one and drop it where it can eventually move. You
                cannot drop a pawn to give immediate mate or onto a file where you have an unpromoted pawn.
            </p>
            <p>
                Four identical positions draw unless a player gives continuous check and loses. To declare a win, move
                your king safely into the opponent’s camp with ten other pieces there. Count five for each rook or
                bishop and one for each other non-king in camp or hand. Sente needs 28 points and Gote needs 27.
            </p>
        </details>
    );
}
