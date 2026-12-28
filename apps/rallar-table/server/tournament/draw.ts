import { Either } from '../../../../packages/shared/resilience/Either.ts';

import {
    computeSchedule,
    isComplete,
    standings,
    type Draw,
    type DrawMatch,
    type TournamentFormat
} from '../../src/tournament/draw.ts';
import { entrantLimit } from '../../src/tournament/roster.ts';

interface DrawResult {
    readonly slot: number;
    readonly attempt: number;
    readonly outcome: number | 'draw' | 'replay';
}

export function createDraw(ids: readonly number[], format: TournamentFormat = 'knockout'): Either<string, Draw> {
    if (format === 'knockout' && ids.length !== 4 && ids.length !== 8) {
        return Either.ofLeft('Check in four or eight players for a knockout.');
    }
    if (ids.length < 2 || ids.length > entrantLimit) {
        return Either.ofLeft('Check in two to eight players.');
    }
    if (new Set(ids).size !== ids.length || ids.some((id) => !Number.isSafeInteger(id) || id < 1)) {
        return Either.ofLeft('Each player needs a distinct number.');
    }
    const matches = computeSchedule(ids, format);
    return Either.ofRight(
        format === 'round-robin'
            ? { format, matches, champion: null, recentResults: [] }
            : { format, matches, champion: null }
    );
}

export function computeDraw(
    draw: Draw,
    { slot, attempt, outcome }: DrawResult,
    evidence: 'physical' | 'digital' = 'digital'
): Either<string, Draw> {
    const match = draw.matches.find((entry) => entry.slot === slot);
    if (!match || match.attempt !== attempt) {
        return Either.ofLeft('This attempt is no longer current.');
    }
    if (isComplete(match)) {
        return (match.drawn ? 'draw' : match.winner) === outcome
            ? Either.ofRight(draw)
            : Either.ofLeft('The result has already been confirmed.');
    }
    const [first, second] = match.players;
    if (first === null || second === null) {
        return Either.ofLeft('Wait for both players to advance.');
    }
    const matches = [...draw.matches];
    if (outcome === 'replay' || (outcome === 'draw' && draw.format !== 'round-robin')) {
        const { sources } = match;
        matches[slot - 1] = {
            ...match,
            players: outcome === 'draw' ? [second, first] : match.players,
            sources: outcome === 'draw' && sources ? [sources[1], sources[0]] : sources,
            attempt: attempt + 1
        };
        return Either.ofRight({ ...draw, matches });
    }
    if (outcome !== 'draw' && outcome !== first && outcome !== second) {
        return Either.ofLeft('The winner must be one of the two players.');
    }
    const winner = outcome === 'draw' ? null : outcome;
    matches[slot - 1] = { ...match, winner, evidence, drawn: winner === null };
    if (draw.format === 'round-robin') {
        const league = { ...draw, matches, recentResults: [...draw.recentResults, slot].slice(-2) };
        const leaders = matches.every(isComplete) ? standings(league).filter((entry) => entry.rank === 1) : [];
        return Either.ofRight({ ...league, champion: leaders.length === 1 ? leaders[0].id : null });
    }
    const next = draw.format === 'winner-stays'
        ? matches[slot]
        : matches.find((entry) => entry.sources?.includes(slot));
    if (!next) {
        return Either.ofRight({ ...draw, matches, champion: winner });
    }
    const players: DrawMatch['players'] = next.sources?.[1] === slot
        ? [next.players[0], winner]
        : [winner, next.players[1]];
    matches[next.slot - 1] = { ...next, players };
    return Either.ofRight({ ...draw, matches });
}
