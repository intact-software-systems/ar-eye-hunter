import type { Difficulty } from './computer-match.tsx';
import type {
    Seat,
    TableRules,
    TurnState
} from './table-match.ts';

interface SearchStrategy<P extends TurnState, A> {
    readonly legalTurns: (position: P) => readonly A[];
    readonly apply: TableRules<P, A>['apply'];
    readonly evaluate: (position: P, side: Seat, depth: number) => number;
    readonly mediumNodes: number;
    readonly hardNodes: number;
}

interface SearchTurnInput<P extends TurnState, A> {
    readonly position: P;
    readonly level: Difficulty;
    readonly random: number;
    readonly strategy: SearchStrategy<P, A>;
}

interface SearchWindow {
    readonly depth: number;
    readonly alpha: number;
    readonly beta: number;
}

export function searchTurn<P extends TurnState, A>(
    { position, level, random, strategy }: SearchTurnInput<P, A>
): A | undefined {
    const turns = strategy.legalTurns(position);
    const index = Math.min(turns.length - 1, Math.max(0, Math.floor(random * turns.length)));
    let chosen = turns[index] ?? turns[0];
    if (level === 'Easy' || turns.length <= 1) {
        return chosen;
    }
    const maximumDepth = level === 'Hard' ? 8 : 4;
    const search = new Search(strategy, position.side, level === 'Hard' ? strategy.hardNodes : strategy.mediumNodes);
    for (let depth = 1; depth <= maximumDepth; depth++) {
        let best = -Infinity;
        let candidate = chosen;
        for (const turn of turns) {
            const score = search.scoreTurn(position, turn, { depth, alpha: best, beta: Infinity });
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

class Search<P extends TurnState, A> {
    private readonly strategy: SearchStrategy<P, A>;
    private readonly side: Seat;
    private remaining: number;

    constructor(strategy: SearchStrategy<P, A>, side: Seat, nodes: number) {
        this.strategy = strategy;
        this.side = side;
        this.remaining = nodes;
    }

    scoreTurn(position: P, turn: A, window: SearchWindow): number | undefined {
        if (this.remaining <= 0) {
            return undefined;
        }
        this.remaining--;
        const next = this.strategy.apply(position, turn).right;
        if (!next) {
            throw new Error('Generated turn is illegal.');
        }
        const depth = window.depth - 1;
        if (next.result || depth === 0) {
            return this.strategy.evaluate(next, this.side, depth);
        }
        let { alpha, beta } = window;
        const maximizing = next.side === this.side;
        let best = maximizing ? -Infinity : Infinity;
        for (const reply of this.strategy.legalTurns(next)) {
            const score = this.scoreTurn(next, reply, { depth, alpha, beta });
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
}
