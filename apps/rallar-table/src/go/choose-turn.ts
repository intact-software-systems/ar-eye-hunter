import type { Difficulty } from '../computer-match.tsx';
import { computeArea } from './area.ts';
import type { Action, Position } from './go.ts';
import {
    computeGroup,
    computePlacement,
    resolveGrid
} from './stones.ts';

interface Settlement {
    /** The side to move keeps its lead even if the other side gets every open point. */
    readonly won: boolean;
    /** The empty points that can still change the result. */
    readonly open: ReadonlySet<number>;
}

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
        const value = computePlacementValue(move.captured, move.liberties, level);
        const score = level === 'Hard' || level === 'Expert' ? value + computeStrategy(position, point, level) : value;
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

function computeSettlement(position: Position): Settlement {
    const { owners, black, white, neutral } = computeArea(position);
    const lead = position.side === 0 ? black - white : white - black;
    return {
        won: lead > neutral,
        open: new Set(lead < -neutral ? [] : owners.flatMap((owner, point) => owner === null ? point : []))
    };
}

function computePlacementValue(captured: number, liberties: number, level: Difficulty) {
    const value = captured * 20 + Math.min(level === 'Expert' ? 5 : 4, liberties);
    if (level === 'Beginner') {
        return -value;
    }
    if (level === 'Easy') {
        return 0;
    }
    const danger = level === 'Expert' && liberties <= 2 ? 6 : 0;
    return value - danger;
}

function computeStrategy({ board, side }: Position, point: number, level: 'Hard' | 'Expert') {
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
        if (level === 'Expert' && board[next] !== side && (liberties === 3 || liberties === 4)) {
            score += liberties === 3 ? 6 : 4;
        }
        if (level === 'Expert' && board[next] === side && liberties === 2) {
            score += 3;
        }
        for (const member of members) {
            visited.add(member);
        }
    }
    return score;
}
