import type { BoardProps } from '../table-match.ts';
import { useBoardScene } from '../use-board-scene.ts';
import {
    colours,
    legalTurns,
    mancala,
    pitNumber,
    rows,
    stores,
    toScore,
    type Position
} from './mancala.ts';
import './mancala.css';

interface MancalaBoardProps extends BoardProps<Position, number> {
    readonly watching?: boolean;
}

export function MancalaBoard(
    { position, seat, orientation = seat, disabled, ended, onTurn, watching }: MancalaBoardProps
) {
    const top = orientation === 0 ? 1 : 0;
    const available = disabled ? [] : legalTurns(position);
    const pits = [...rows[top].toReversed(), ...rows[orientation]];
    const order = [...pits, stores[top], stores[orientation]];
    const { canvas, visible } = useBoardScene(order.map((index) => position.board[index]), loadScene);
    const direction = seat === orientation ? 'Sow right →' : 'Sow left ←';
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
                    {[top, orientation].map((player) => (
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
            {!ended && !disabled && <p>Choose a pit in your row · {direction}</p>}
            {!watching && !ended && disabled && seat === orientation && <p>Your store is on the right →</p>}
        </div>
    );
}

async function loadScene() {
    const { MancalaScene } = await import('./mancala-scene.ts');
    return (canvas: HTMLCanvasElement) => new MancalaScene(canvas);
}
