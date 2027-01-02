import type { Difficulty } from '../computer-match.tsx';
import {
    extend,
    legalTurns,
    type Action,
    type Tile,
    type View
} from './dominoes.ts';

export function chooseTurn(view: View, level: Difficulty, random: number): Action | undefined {
    const turns = legalTurns(view);
    if (level === 'Easy' || turns.length < 2) {
        return turns[Math.floor(random * turns.length)];
    }
    let best = -Infinity;
    let chosen: Action | undefined;
    for (const action of turns) {
        if (typeof action === 'string') {
            return action;
        }
        const [index, end] = action;
        const tile = view.hand[index];
        let score = tile[0] + tile[1];
        if (level !== 'Medium') {
            const chain = extend(view.chain, tile, end);
            const remaining = view.hand.toSpliced(index, 1);
            const left = chain[0][0];
            const right = chain[chain.length - 1][1];
            const exits = computeMatchCount(remaining, left, right);
            score += exits * 4;
            if (level === 'Beginner') {
                score = -score;
            }
            if (level === 'Expert') {
                // Each end matches seven double-six tiles. Distinct ends share exactly one tile.
                const possible = left === right ? 7 : 13;
                const unseen = possible - computeMatchCount(chain, left, right) - exits;
                score += (tile[0] === tile[1] ? 8 : 0) - unseen * 3;
            }
        }
        if (score > best) {
            best = score;
            chosen = action;
        }
    }
    return chosen;
}

function computeMatchCount(tiles: readonly Tile[], left: number, right: number) {
    return tiles.filter((piece) => piece.includes(left) || piece.includes(right)).length;
}
