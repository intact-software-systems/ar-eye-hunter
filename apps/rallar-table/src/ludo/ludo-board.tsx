import type { BoardProps } from '../table-match.ts';
import { useBoardScene } from '../use-board-scene.ts';
import {
    computeStacks,
    enamel,
    LudoTrack,
    squareLabel,
    stackLabel,
    type PawnStack
} from './ludo-track.tsx';
import {
    corner,
    legalTurns,
    ludo,
    pass,
    type Position
} from './ludo.ts';
import './ludo.css';

interface LudoBoardProps extends BoardProps<Position, number, number> {
    readonly watching?: boolean;
}

export function LudoBoard({ position, seat, disabled, ended, onTurn, watching, orientation }: LudoBoardProps) {
    const { pawns } = position;
    const count = pawns.length;
    const home = corner(count, seat);
    const turned = orientation === 1;
    const stacks = computeStacks(position).map((stack) =>
        turned ? { ...stack, x: 15 - stack.x, y: 15 - stack.y } : stack
    );
    const { canvas, visible } = useBoardScene(stacks, loadScene);
    const moves = disabled || ended ? [] : legalTurns(position);
    return (
        <div
            className="ludo"
            role="group"
            aria-label="Ludo board"
            onClickCapture={(event) => {
                // A six can leave the same control enabled for a fresh roll.
                if (event.detail > 1) {
                    event.stopPropagation();
                }
            }}
        >
            <div className="board-frame">
                <div className="board">
                    <LudoTrack count={count} turned={turned} />
                    <canvas ref={canvas} hidden={!visible} aria-hidden="true" />
                    {stacks.map((stack) => (
                        <Pawn
                            key={stackLabel(stack)}
                            stack={stack}
                            visible={visible}
                            allowed={stack.home === home && moves.includes(stack.pawns[0])}
                            onTurn={onTurn}
                        />
                    ))}
                </div>
            </div>
            {!ended && <LudoMoves position={position} seat={seat} onTurn={onTurn} watching={watching} moves={moves} />}
        </div>
    );
}

interface LudoMovesProps extends Pick<LudoBoardProps, 'position' | 'seat' | 'onTurn' | 'watching'> {
    readonly moves: readonly number[];
}

function LudoMoves({ position, seat, moves, watching, onTurn }: LudoMovesProps) {
    const { pawns, side, die } = position;
    return (
        <div className="ludo-moves">
            <div className="ludo-roll">
                <span role="img" aria-label={'Die ' + die}>{String.fromCodePoint(0x267f + die)}</span>
                {ludo.colours(pawns.length)[side]} rolled {die}
            </div>
            {!watching && (moves.includes(pass)
                ? <button onClick={() => onTurn(pass)}>Pass</button>
                : pawns[seat].map((step, pawn) => (
                    <button
                        key={pawn}
                        disabled={!moves.includes(pawn)}
                        onClick={() => onTurn(pawn)}
                    >
                        Pawn {pawn + 1} <small>{squareLabel(step)}</small>
                    </button>
                )))}
        </div>
    );
}

interface PawnProps {
    readonly stack: PawnStack;
    readonly visible: boolean;
    readonly allowed: boolean;
    readonly onTurn: (action: number) => void;
}

function Pawn({ stack, visible, allowed, onTurn }: PawnProps) {
    const { x, y, scale, home, pawns } = stack;
    const style = {
        fontSize: scale * 3 + 'cqw',
        left: x / 15 * 100 + '%',
        top: y / 15 * 100 + '%',
        width: scale * 6 + '%',
        background: visible ? 'transparent' : enamel[home]
    };
    const label = stackLabel(stack);
    const mark = pawns.length === 1 ? pawns[0] + 1 : '×' + pawns.length;
    return allowed
        ? (
            <button className="ludo-pawn" style={style} aria-label={'Move ' + label} onClick={() => onTurn(pawns[0])}>
                {mark}
            </button>
        )
        : <span className="ludo-pawn" style={style} role="img" aria-label={label}>{mark}</span>;
}

async function loadScene() {
    const { LudoScene } = await import('./ludo-scene.ts');
    return (canvas: HTMLCanvasElement) => new LudoScene(canvas);
}
