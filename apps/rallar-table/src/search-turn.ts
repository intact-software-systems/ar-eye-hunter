import type { Difficulty } from './computer-match.tsx';
import type {
    TableRules,
    TurnState
} from './table-match.ts';

export interface SearchLimits {
    readonly maximumDepth: number;
    readonly nodes: number;
}

interface SearchStrategy<P extends TurnState<number>, A> {
    readonly legalTurns: (position: P) => readonly A[];
    readonly apply: TableRules<P, A>['apply'];
    readonly evaluate: (position: P, side: P['side'], depth: number) => number;
}

interface SearchBudget {
    readonly mediumNodes: number;
    readonly hardNodes: number;
}

interface SearchDepthPolicy {
    computeLimits(level: 'Medium' | 'Hard' | 'Expert', turnCount: number): SearchLimits;
}

interface SearchTurnInput<P extends TurnState<number>, A> {
    readonly position: P;
    readonly level: Difficulty;
    readonly random: number;
    readonly strategy: SearchStrategy<P, A> & (SearchBudget | SearchDepthPolicy);
}

interface SearchWindow {
    readonly depth: number;
    readonly alpha: number;
    readonly beta: number;
}

export function searchTurn<P extends TurnState<number>, A>(
    { position, level, random, strategy }: SearchTurnInput<P, A>
): A | undefined {
    const turns = strategy.legalTurns(position);
    const index = Math.min(turns.length - 1, Math.max(0, Math.floor(random * turns.length)));
    let chosen = turns[index] ?? turns[0];
    if (level === 'Easy' || turns.length <= 1) {
        return chosen;
    }

    const { maximumDepth, nodes } = computeSearchLimits(level, strategy, turns.length);
    const search = new Search(strategy, position.side, nodes);
    for (let depth = 1; depth <= maximumDepth; depth++) {
        let best = -Infinity;
        let candidate = chosen;
        for (const turn of turns) {
            const evaluation = search.scoreTurn(position, turn, { depth, alpha: best, beta: Infinity });
            if (evaluation === undefined) {
                return chosen;
            }
            // Beginner deliberately offers the player the weakest legal one-ply reply.
            const score = level === 'Beginner' ? -evaluation : evaluation;
            if (score > best) {
                best = score;
                candidate = turn;
            }
        }
        chosen = candidate;
    }
    return chosen;
}

function computeSearchLimits(
    level: Exclude<Difficulty, 'Easy'>,
    strategy: SearchBudget | SearchDepthPolicy,
    turnCount: number
): SearchLimits {
    if (level === 'Beginner') {
        return { maximumDepth: 1, nodes: turnCount };
    }
    if ('computeLimits' in strategy) {
        return strategy.computeLimits(level, turnCount);
    }
    switch (level) {
        case 'Medium':
            return { maximumDepth: 4, nodes: strategy.mediumNodes };
        case 'Hard':
            return { maximumDepth: 8, nodes: strategy.hardNodes };
        case 'Expert':
            return { maximumDepth: 10, nodes: strategy.hardNodes * 4 };
    }
}

class Search<P extends TurnState<number>, A> {
    private readonly strategy: SearchStrategy<P, A>;
    private readonly side: P['side'];
    private remaining: number;

    constructor(strategy: SearchStrategy<P, A>, side: P['side'], nodes: number) {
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
