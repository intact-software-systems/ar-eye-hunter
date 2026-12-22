import { applyTurn, legalTurns, type Position, type Side } from './checkers.ts';

export type Difficulty = 'Easy' | 'Medium' | 'Hard';
export interface SearchRequest {
    readonly id: string;
    readonly revision: number;
    readonly position: Position;
    readonly level: Difficulty;
}

interface Search {
    readonly side: Side;
    remaining: number;
}

interface SearchWindow {
    readonly depth: number;
    readonly alpha: number;
    readonly beta: number;
}

export function chooseTurn(position: Position, level: Difficulty, random: number): readonly string[] {
    const turns = legalTurns(position);
    if (!turns.length) {
        return [];
    }
    const index = Math.min(turns.length - 1, Math.max(0, Math.floor(random * turns.length)));
    let chosen = turns[index] ?? turns[0];
    if (level === 'Easy' || turns.length === 1) {
        return chosen;
    }
    const search = { side: position.side, remaining: level === 'Hard' ? 12000 : 1500 };
    const maximumDepth = level === 'Hard' ? 8 : 4;
    for (let depth = 1; depth <= maximumDepth; depth++) {
        let best = -Infinity;
        let candidate = chosen;
        for (const turn of turns) {
            const next = applyTurn(position, turn).right;
            if (!next) {
                throw new Error('Generated turn is illegal.');
            }
            const score = minimax(next, search, { depth: depth - 1, alpha: best, beta: Infinity });
            if (score === undefined) {
                return chosen;
            }
            if (score > best) {
                best = score;
                candidate = turn;
            }
        }
        chosen = candidate;
    }
    return chosen;
}

function minimax(
    position: Position,
    search: Search,
    window: SearchWindow
): number | undefined {
    if (search.remaining <= 0) {
        return undefined;
    }
    search.remaining--;
    const { depth } = window;
    let { alpha, beta } = window;
    if (position.result || depth === 0) {
        return evaluate(position, search.side, depth);
    }
    const maximizing = position.side === search.side;
    let best = maximizing ? -Infinity : Infinity;
    for (const turn of legalTurns(position)) {
        const next = applyTurn(position, turn).right;
        if (!next) {
            throw new Error('Generated turn is illegal.');
        }
        const score = minimax(next, search, { depth: depth - 1, alpha, beta });
        if (score === undefined) {
            return undefined;
        }
        if (maximizing) {
            best = Math.max(best, score);
            alpha = Math.max(alpha, best);
        }
        else {
            best = Math.min(best, score);
            beta = Math.min(beta, best);
        }
        if (alpha >= beta) {
            break;
        }
    }
    return best;
}

function evaluate(position: Position, side: Side, depth: number): number {
    if (position.result) {
        if (position.result.winner === 'draw') {
            return 0;
        }
        return position.result.winner === side ? 10000 + depth : -10000 - depth;
    }
    let redScore = 0;
    for (const piece of Object.values(position.board)) {
        switch (piece) {
            case 'red':
                redScore += 100;
                break;
            case 'redKing':
                redScore += 175;
                break;
            case 'ivory':
                redScore -= 100;
                break;
            case 'ivoryKing':
                redScore -= 175;
                break;
        }
    }
    return side === 0 ? redScore : -redScore;
}
