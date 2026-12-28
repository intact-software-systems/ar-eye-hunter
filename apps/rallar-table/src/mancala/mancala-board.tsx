import type { BoardProps } from '../table-match.ts';
import { useBoardScene } from '../use-board-scene.ts';
import { colours, legalTurns, mancala, pitNumber, rows, stores, toScore, type Position } from './mancala.ts';
import './mancala.css';

export function MancalaBoard({ position, seat, disabled, ended, onTurn }: BoardProps<Position, number>) {
    const opponent = seat === 0 ? 1 : 0;
    const available = disabled ? [] : legalTurns(position);
    const pits = [...rows[opponent].toReversed(), ...rows[seat]];
    const order = [...pits, stores[opponent], stores[seat]];
    const { canvas, visible } = useBoardScene(order.map((index) => position.board[index]), loadScene);
    return (
        <div className="mancala">
            <div className="mancala-frame">
                <div className={visible ? 'mancala-grid' : 'mancala-grid flat'} role="group" aria-label="Mancala board">
                    <canvas ref={canvas} hidden={!visible} aria-hidden="true" />
                    {pits.map((pit) => {
                        const label = mancala.describe(pit, position);
                        const seeds = position.board[pit];
                        return (
                            <button
                                key={pit}
                                disabled={!available.includes(pit)}
                                onClick={() => onTurn(pit)}
                                aria-label={label + ', ' + seeds + (seeds === 1 ? ' seed' : ' seeds')}
                            >
                                <small>{pitNumber(pit)}</small>
                                <i />
                                <b>{seeds}</b>
                            </button>
                        );
                    })}
                    {[opponent, seat].map((player) => (
                        <div
                            key={player}
                            className={'mancala-store side' + player}
                            aria-label={colours[player] + ' store'}
                            role="group"
                        >
                            <i />
                            <b>{position.board[stores[player]]}</b>
                        </div>
                    ))}
                </div>
            </div>
            {!position.result && <p aria-live="polite">{toScore(position.board)}</p>}
            {!ended && <p>{disabled ? 'Your store is on the right →' : 'Choose a pit in your row · Sow right →'}</p>}
        </div>
    );
}

async function loadScene() {
    const { MancalaScene } = await import('./mancala-scene.ts');
    return (canvas: HTMLCanvasElement) => new MancalaScene(canvas);
}
