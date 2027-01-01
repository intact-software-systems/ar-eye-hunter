import type { BoardProps } from '../table-match.ts';
import { useBoardScene } from '../use-board-scene.ts';
import {
    colours,
    counts,
    legalMoves,
    squares,
    type Position
} from './reversi.ts';
import './reversi.css';

const blackOrder = squares.toSorted((a, b) => Number(b[1]) - Number(a[1]));
const whiteOrder = blackOrder.toReversed();

export function ReversiBoard({ position, orientation, disabled, onTurn }: BoardProps<Position, string>) {
    const rotated = orientation === 1;
    const order = rotated ? whiteOrder : blackOrder;
    const available = disabled ? [] : legalMoves(position);
    const [black, white] = counts(position);
    const { canvas, visible } = useBoardScene(blackOrder.map((square) => position.board[square]), loadScene);
    return (
        <div className="reversi">
            <div className="board-frame">
                <div className="board">
                    <canvas
                        ref={canvas}
                        hidden={!visible}
                        aria-hidden="true"
                        style={{ transform: rotated ? 'rotate(180deg)' : undefined }}
                    />
                    <div className={visible ? 'squares' : 'squares flat'} role="group" aria-label="Reversi board">
                        {order.map((square, cell) => {
                            const disc = position.board[square];
                            const hint = available.includes(square);
                            const name = disc === undefined ? 'empty' : colours[disc];
                            return (
                                <button
                                    key={square}
                                    disabled={!hint}
                                    onClick={() => onTurn(square)}
                                    aria-label={square + ' ' + name + (hint ? ' available' : '')}
                                    className={hint ? 'target' : ''}
                                >
                                    {cell % 8 === 0 && <span className="rank" aria-hidden="true">{square[1]}</span>}
                                    {cell >= 56 && <span className="file" aria-hidden="true">{square[0]}</span>}
                                    {!visible && disc !== undefined && <i className={'piece colour' + disc} />}
                                </button>
                            );
                        })}
                    </div>
                </div>
            </div>
            <div aria-live="polite" className="reversi-score">
                Black {black} · White {white}
                {position.passed !== undefined && <span>· {colours[position.passed]} passes</span>}
            </div>
        </div>
    );
}

async function loadScene() {
    const { ReversiScene } = await import('./reversi-scene.ts');
    return (canvas: HTMLCanvasElement) => new ReversiScene(canvas);
}
