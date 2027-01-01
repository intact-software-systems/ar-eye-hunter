import type { Position } from './go.ts';
import { computeGroup, resolveGrid } from './stones.ts';

export function computeStrategy({ board, side }: Position, point: number, level: 'Hard' | 'Expert') {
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
