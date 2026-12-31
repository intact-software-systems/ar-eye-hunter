import type { Difficulty } from '../computer-match.tsx';
import { searchTurn } from '../search-turn.ts';
import { legalSites, ridgeLines, type Position } from './ridge-lines.ts';
import { computeIncome, sites } from './trails.ts';

export function chooseTurn(position: Position, level: Difficulty, random: number) {
    if (position.result) {
        return;
    }
    const strategy = {
        legalTurns(current: Position) {
            const moves = legalSites(current);
            const first = level === 'Easy' ? 0 : Math.floor(random * moves.length);
            const ordered = [...moves.slice(first), ...moves.slice(0, first)];
            // On stronger levels always spend both supply. The unused unit would expire.
            if (level === 'Easy' || level === 'Beginner' || level === 'Medium') {
                return ordered.flatMap((site) => [site, site + sites.length]);
            }
            return ordered.map((site) => site + sites.length);
        },
        apply: ridgeLines.rules(position.scores.length).apply,
        evaluate: level === 'Medium'
            ? (position: Position, seat: number) => computeIncome(position.board, position.scores.length)[seat]
            : evaluate,
        mediumNodes: 16,
        hardNodes: 22
    };
    return searchTurn({ position, level, random, strategy });
}

function evaluate({ board, scores, result }: Position, side: number) {
    if (result) {
        if (result.winner === 'draw') {
            return 0;
        }
        return result.winner === side ? 10000 : -10000;
    }
    const income = computeIncome(board, scores.length);
    const values = scores.map((score, seat) => score * 100 + income[seat] * 90);
    for (const { owner, strength } of board.slice(4)) {
        if (owner >= 0) {
            values[owner] += Math.min(4, strength);
        }
    }
    return values[side] - Math.max(...values.filter((_, seat) => seat !== side));
}
