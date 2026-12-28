export type TournamentFormat = 'knockout' | 'round-robin' | 'winner-stays';

export type Draw =
    & {
        readonly matches: readonly DrawMatch[];
        readonly champion: number | null;
    }
    & (
        | { readonly format: 'knockout' | 'winner-stays'; }
        | { readonly format: 'round-robin'; readonly recentResults: readonly number[]; }
    );

export interface DrawMatch {
    readonly slot: number;
    readonly round: 'Quarterfinal' | 'Semifinal' | 'Final' | `Round ${number}` | `Challenge ${number}`;
    readonly sources: readonly [number, number] | null;
    readonly players: readonly [number | null, number | null];
    readonly attempt: number;
    readonly winner: number | null;
    readonly drawn: boolean;
    readonly evidence: 'physical' | 'digital' | null;
}

export interface Standing {
    readonly id: number;
    readonly played: number;
    readonly wins: number;
    readonly draws: number;
    readonly points: number;
    readonly rank: number;
}

export function isComplete(match: DrawMatch) {
    return match.drawn || match.winner !== null;
}

export function standings(draw: Draw): readonly Standing[] {
    const ids = new Set(draw.matches.flatMap((match) => match.players).filter((id) => id !== null));
    const completed = draw.matches.filter(isComplete);
    const scores = Array.from(ids, (id) => {
        const games = completed.filter((match) => match.players.includes(id));
        const wins = games.filter((match) => match.winner === id).length;
        const draws = games.filter((match) => match.drawn).length;
        return { id, played: games.length, wins, draws, points: 3 * wins + draws };
    });
    scores.sort((left, right) => right.points - left.points || left.id - right.id);
    return scores.map((score) => ({
        ...score,
        rank: scores.findIndex((entry) => entry.points === score.points) + 1
    }));
}

const opening = { evidence: null, attempt: 1, winner: null, drawn: false, sources: null };

export function computeSchedule(ids: readonly number[], format: TournamentFormat): DrawMatch[] {
    return format === 'round-robin'
        ? computeRoundRobin(ids)
        : format === 'winner-stays'
        ? computeChallenges(ids)
        : computeKnockout(ids);
}

function computeKnockout(ids: readonly number[]): DrawMatch[] {
    const matches: DrawMatch[] = [];
    for (let size = ids.length; size >= 2; size /= 2) {
        const round = size === 8 ? 'Quarterfinal' : size === 4 ? 'Semifinal' : 'Final';
        const firstRound = size === ids.length;
        const previousStart = matches.length - size + 1;
        for (let i = 0; i < size; i += 2) {
            matches.push({
                ...opening,
                slot: matches.length + 1,
                round,
                sources: firstRound ? null : [previousStart + i, previousStart + i + 1],
                players: firstRound ? [ids[i], ids[i + 1]] : [null, null]
            });
        }
    }
    return matches;
}

function computeChallenges(ids: readonly number[]): DrawMatch[] {
    return ids.slice(1).map((challenger, index) => ({
        ...opening,
        slot: index + 1,
        round: `Challenge ${index + 1}`,
        players: [index === 0 ? ids[0] : null, challenger]
    }));
}

function computeRoundRobin(ids: readonly number[]): DrawMatch[] {
    // A fixed pivot faces each rotating player once. For odd sizes it represents a bye.
    const rotating = ids.length % 2 ? [...ids] : ids.slice(1);
    const matches: DrawMatch[] = [];
    for (let round = 1; round <= rotating.length; round++) {
        if (ids.length % 2 === 0) {
            matches.push({
                ...opening,
                slot: matches.length + 1,
                round: `Round ${round}`,
                players: round % 2 ? [ids[0], rotating[0]] : [rotating[0], ids[0]]
            });
        }
        for (let index = 1; index <= Math.floor(rotating.length / 2); index++) {
            matches.push({
                ...opening,
                slot: matches.length + 1,
                round: `Round ${round}`,
                players: [rotating[index], rotating[rotating.length - index]]
            });
        }
        rotating.push(rotating.shift()!);
    }
    return matches;
}
