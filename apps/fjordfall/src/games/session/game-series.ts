import type { Score } from '../game-definition.ts';

const pauseTicks = 180;
const nextRound = ' · Next round in ';

/** A result also stands between two rounds. A guest in a room sees the status alone, so the text itself has to tell. */
export function hasGameEnded(result: string): boolean {
    return result !== '' && !result.includes(nextRound);
}

export class GameSeries {
    private readonly points = new Map<string, number>();
    private round = 1;
    private finished?: readonly Score[];
    private endTick = 0;
    private readonly rounds: number;

    constructor(rounds: number) {
        this.rounds = rounds;
    }

    standings(scores: readonly Score[]) {
        if (this.finished) {
            return this.finished;
        }
        // Only active competitors occupy leaderboard slots. Preserve banked points for a return.
        return scores.map(({ name, points }) => ({ name, points: points + (this.points.get(name) ?? 0) }))
            .sort((a, b) => b.points - a.points || (a.name < b.name ? -1 : 1));
    }

    finish(tick: number, scores: readonly Score[]) {
        this.finished = this.standings(scores);
        this.endTick = tick;
    }

    get intermission() {
        return !!this.finished && this.round < this.rounds;
    }

    restart(tick: number) {
        if (!this.finished || this.round === this.rounds || tick - this.endTick < pauseTicks) {
            return false;
        }
        for (const score of this.finished) {
            this.points.set(score.name, score.points);
        }
        this.round++;
        this.finished = undefined;
        return true;
    }

    progress(label: string) {
        return 'Round ' + this.round + ' of ' + this.rounds + ' · ' + label;
    }

    result(winner: string, tick: number) {
        if (!this.finished) {
            return '';
        }
        if (this.round < this.rounds) {
            return winner + nextRound + Math.ceil((this.endTick + pauseTicks - tick) / 60);
        }
        const [first, second] = this.finished;
        if (!first || first.points === second?.points) {
            return 'Series tied';
        }
        if (!second && winner === 'Time is up') {
            return winner;
        }
        return first.name + ' won the series';
    }
}
