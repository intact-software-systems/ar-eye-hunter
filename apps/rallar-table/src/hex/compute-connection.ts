import type { Seat } from '../table-match.ts';

export const size = 11;

interface Connection {
    readonly cost: number;
    readonly path: readonly number[];
}

const cells = Array.from({ length: size * size }, (_, index) => index);
const neighbours = cells.map(computeNeighbours);
const start = [cells.slice(0, size), cells.filter((cell) => cell % size === 0)];
const finish = [cells.slice(-size), cells.filter((cell) => cell % size === size - 1)];

export function computeConnection(board: readonly (Seat | null)[], side: Seat, maxCost: number): Connection {
    // A cell's entry cost depends only on its occupant. Exhaust the zero-cost
    // flood before entering the next layer so the first visit is optimal.
    const parent = new Int16Array(cells.length).fill(-1);
    let layer = start[side].filter((cell) => board[cell] === side);
    let next = start[side].filter((cell) => board[cell] === null);
    for (const cell of start[side]) {
        parent[cell] = cell;
    }

    for (let cost = 0; cost <= maxCost; cost++) {
        for (const cell of layer) {
            if (finish[side].includes(cell)) {
                return { cost, path: computePath(parent, cell) };
            }
            for (const neighbour of neighbours[cell]) {
                if (parent[neighbour] !== -1) {
                    continue;
                }
                parent[neighbour] = cell;
                if (board[neighbour] === side) {
                    layer.push(neighbour);
                }
                else if (board[neighbour] === null) {
                    next.push(neighbour);
                }
            }
        }
        if (!next.length) {
            break;
        }
        layer = next;
        next = [];
    }
    return { cost: Infinity, path: [] };
}

function computePath(parent: Int16Array, end: number): readonly number[] {
    const path = [end];
    for (let cell = end; parent[cell] !== cell; cell = parent[cell]) {
        path.push(parent[cell]);
    }
    return path.reverse();
}

function computeNeighbours(cell: number): readonly number[] {
    const column = cell % size;
    const adjacent = [cell - size, cell + size];
    if (column > 0) {
        adjacent.push(cell - 1, cell + size - 1);
    }
    if (column < size - 1) {
        adjacent.push(cell + 1, cell - size + 1);
    }
    return adjacent.filter((index) => index >= 0 && index < size * size);
}
