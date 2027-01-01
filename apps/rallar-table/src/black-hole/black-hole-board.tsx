import type { BoardProps } from '../table-match.ts';
import {
    colours,
    computeSums,
    labels,
    neighbours,
    rows,
    type Position
} from './black-hole.ts';
import './black-hole.css';

const blueRows = rows.toReversed().map((row) => row.toReversed());

export function BlackHoleBoard(
    { position, orientation, disabled, ended, onTurn }: BoardProps<Position, number, number>
) {
    const displayRows = orientation === 1 ? blueRows : rows;
    const { board, last, side, next, result } = position;
    const hole = result ? board.indexOf(0) : undefined;
    const totals = hole === undefined ? undefined : computeSums(board, hole);
    const playable = !disabled && !ended;

    function cellButton(cell: number) {
        const stone = board[cell];
        const owner = stone > 0 ? 'Red' : 'Blue';
        const counted = hole !== undefined && neighbours[hole].includes(cell);
        const empty = playable ? 'empty available' : 'empty';
        const description = cell === hole ? 'black hole' : stone ? owner + ' ' + Math.abs(stone) : empty;
        return (
            <button
                key={cell}
                aria-label={labels[cell] + ' ' + description + (counted ? ' counted' : '') +
                    (cell === last ? ' last move' : '')}
                className={cell === hole ? 'hole' : stone ? owner : ''}
                data-counted={counted}
                data-last={cell === last}
                disabled={!playable || !!stone}
                onClick={() => onTurn(cell)}
            >
                {cell === hole ? null : stone ? Math.abs(stone) : labels[cell]}
            </button>
        );
    }

    return (
        <div className="black-hole">
            <div className="black-hole-sky" role="group" aria-label="Black Hole board">
                {displayRows.map((row) => <div key={row[0]}>{row.map(cellButton)}</div>)}
            </div>
            <p aria-live="polite">
                {totals && hole !== undefined
                    ? 'Around ' + labels[hole] + ' · ● Red ' + totals[0] + ' · ■ Blue ' + totals[1]
                    : playable && (side === 0 ? '● ' : '■ ') + colours[side] + ' to place ' + next}
            </p>
        </div>
    );
}
