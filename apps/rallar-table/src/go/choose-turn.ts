import type { Difficulty } from '../computer-match.tsx';
import { computeArea } from './area.ts';
import type { Action, Position } from './go.ts';
import {
    computeGroup,
    computePlacement,
    resolveGrid
} from './stones.ts';

export function chooseTurn(position: Position, level: Difficulty, random: number): Action | undefined {
    if (position.result) {
        return;
    }
    if (position.passes === 2) {
        return position.dead.some((point) => position.board[point] === position.side) ? 'resume' : 'agree';
    }
    const settlement = position.passes === 1 ? computeSettlement(position) : undefined;
    if (settlement?.won) {
        return 'pass';
    }
    const { points, neighbours } = resolveGrid(position.board);
    const choices: number[] = [];
    let best = -Infinity;
    for (const point of points) {
        if (neighbours[point].every((next) => position.board[next] === position.side)) {
            continue;
        }
        const move = computePlacement(position, point).right;
        if (!move || (!move.captured && move.liberties === 1)) {
            continue;
        }
        if (settlement && !move.captured && !settlement.open.has(point)) {
            continue;
        }
        const score = level === 'Easy' ? 0 : move.captured * 20 + Math.min(4, move.liberties) +
            (level === 'Hard' ? computeStrategy(position, point) : 0);
        if (score > best) {
            best = score;
            choices.length = 0;
        }
        if (score === best) {
            choices.push(point);
        }
    }
    return choices[Math.floor(random * choices.length)] ?? 'pass';
}

interface Settlement {
    /** The side to move keeps its lead even if the other side gets every open point. */
    readonly won: boolean;
    /** The empty points that can still change the result. */
    readonly open: ReadonlySet<number>;
}

function computeSettlement(position: Position): Settlement {
    const { owners, black, white, neutral } = computeArea(position);
    const lead = position.side === 0 ? black - white : white - black;
    return {
        won: lead > neutral,
        open: new Set(lead < -neutral ? [] : owners.flatMap((owner, point) => owner === null ? point : []))
    };
}

function computeStrategy({ board, side }: Position, point: number) {
    const { size, neighbours } = resolveGrid(board);
    const x = point % size;
    const y = Math.floor(point / size);
    const edge = Math.min(x, y, size - 1 - x, size - 1 - y);
    let score = edge === 2 ? 2 : 0;
    const visited = new Set<number>();
    for (const next of neighbours[point]) {
        if (board[next] === null || visited.has(next)) {
            continue;
        }
        const { members, liberties } = computeGroup(board, next);
        if (board[next] === side && liberties === 1) {
            score += 8 * members.size;
        }
        if (board[next] !== side && liberties === 2) {
            score += 3 * members.size;
        }
        for (const member of members) {
            visited.add(member);
        }
    }
    return score;
}
