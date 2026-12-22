import type { Position } from './checkers.ts';

function isSquare(value: unknown): value is string {
    return typeof value === 'string' && /^[a-h][1-8]$/.test(value) &&
        (value.charCodeAt(0) + Number(value[1])) % 2 === 0;
}
export function isPath(value: unknown): value is readonly string[] {
    return Array.isArray(value) && value.length >= 2 && value.length <= 13 && value.every(isSquare);
}
export function isPosition(value: unknown): value is Position {
    if (
        typeof value !== 'object' || !value || !('board' in value) || !('side' in value) || !('occurrences' in value) ||
        !('quiet' in value)
    ) {
        return false;
    }
    const { side, quiet, board, occurrences } = value;
    if (
        (side !== 0 && side !== 1) || typeof quiet !== 'number' || !Number.isInteger(quiet) || quiet < 0 || quiet > 80
    ) {
        return false;
    }
    if (
        !board || typeof board !== 'object' || Array.isArray(board) || !occurrences ||
        typeof occurrences !== 'object' || Array.isArray(occurrences)
    ) {
        return false;
    }
    if ('result' in value && value.result !== undefined) {
        const result = value.result;
        if (
            !result || typeof result !== 'object' || !('winner' in result) || !('reason' in result) ||
            typeof result.reason !== 'string' || ![0, 1, 'draw'].some((w) => w === result.winner)
        ) {
            return false;
        }
    }
    return Object.entries(board).every(([key, piece]) =>
        isSquare(key) && ['red', 'ivory', 'redKing', 'ivoryKing'].includes(piece)
    ) && Object.values(occurrences).every((count) => Number.isInteger(count) && count > 0 && count <= 3);
}
