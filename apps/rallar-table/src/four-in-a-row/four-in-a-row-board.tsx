import type { BoardProps } from '../table-match.ts';
import { useBoardScene } from '../use-board-scene.ts';
import {
    colours,
    height,
    legalColumns,
    width,
    winningLine,
    type Position
} from './four-in-a-row.ts';
import './four-in-a-row.css';

const rows = Array.from({ length: height }, (_, index) => height - 1 - index);
const columns = Array.from({ length: width }, (_, column) => column);
const oppositeColumns = columns.toReversed();

export function FourInARowBoard({ position, orientation, disabled, onTurn }: BoardProps<Position, number>) {
    const available = disabled ? [] : legalColumns(position);
    const winners = winningLine(position);
    const { canvas, visible } = useBoardScene(position.columns, loadScene);
    const displayOrder = orientation === 1 ? oppositeColumns : columns;
    return (
        <div className="four-rack">
            <div className="four-slots" role="group" aria-label="Four in a Row board">
                <canvas
                    hidden={!visible}
                    ref={canvas}
                    aria-hidden="true"
                    style={{ transform: orientation === 1 ? 'scaleX(-1)' : undefined }}
                />
                {displayOrder.map((column) => {
                    const stack = position.columns[column];
                    const pieces = stack.map((seat) => colours[seat]).join(', ') || 'empty';
                    const open = available.includes(column);
                    const state = open ? ' available' : stack.length === height ? ' full' : '';
                    return (
                        <button
                            key={column}
                            aria-label={'Column ' + (column + 1) + ' ' + pieces + state}
                            disabled={!open}
                            onClick={() => onTurn(column)}
                        >
                            <b>{column + 1}</b>
                            {rows.map((row) => {
                                const winning = winners.some((cell) => cell.column === column && cell.row === row);
                                return (
                                    <span key={row} className={winning ? 'winning' : ''}>
                                        {!visible && stack[row] !== undefined && (
                                            <i className={'piece colour' + stack[row]} />
                                        )}
                                    </span>
                                );
                            })}
                        </button>
                    );
                })}
            </div>
        </div>
    );
}

async function loadScene() {
    const { FourInARowScene } = await import('./four-in-a-row-scene.ts');
    return (canvas: HTMLCanvasElement) => new FourInARowScene(canvas);
}
