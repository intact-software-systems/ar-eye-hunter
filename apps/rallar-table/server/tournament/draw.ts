import { Either } from '../../../../packages/shared/resilience/Either.ts';

import type { Draw, DrawMatch } from '../../src/tournament/draw.ts';

interface DrawResult {
    readonly slot: number;
    readonly attempt: number;
    readonly outcome: number | 'draw' | 'replay';
}

export function createDraw(ids: readonly number[]): Either<string, Draw> {
    if (ids.length !== 4 && ids.length !== 8) {
        return Either.ofLeft('Check in four or eight players for a knockout.');
    }
    if (new Set(ids).size !== ids.length || ids.some((id) => !Number.isSafeInteger(id) || id < 1)) {
        return Either.ofLeft('Each player needs a distinct number.');
    }
    const matches: DrawMatch[] = [];
    for (let size = ids.length; size >= 2; size /= 2) {
        const round = size === 8 ? 'Quarterfinal' : size === 4 ? 'Semifinal' : 'Final';
        const opening = size === ids.length;
        const previousStart = matches.length - size + 1;
        for (let i = 0; i < size; i += 2) {
            matches.push({
                slot: matches.length + 1,
                round,
                sources: opening ? null : [previousStart + i, previousStart + i + 1],
                players: opening ? [ids[i], ids[i + 1]] : [null, null],
                attempt: 1,
                winner: null
            });
        }
    }
    return Either.ofRight({ matches, champion: null });
}

export function computeDraw(draw: Draw, { slot, attempt, outcome }: DrawResult): Either<string, Draw> {
    const match = draw.matches.find((entry) => entry.slot === slot);
    if (!match || match.attempt !== attempt) {
        return Either.ofLeft('This attempt is no longer current.');
    }
    if (match.winner !== null) {
        return match.winner === outcome
            ? Either.ofRight(draw)
            : Either.ofLeft('The result has already been confirmed.');
    }
    const [first, second] = match.players;
    if (first === null || second === null) {
        return Either.ofLeft('Wait for both players to advance.');
    }
    const matches = [...draw.matches];
    if (outcome === 'draw' || outcome === 'replay') {
        const { sources } = match;
        matches[slot - 1] = {
            ...match,
            players: outcome === 'draw' ? [second, first] : match.players,
            sources: outcome === 'draw' && sources ? [sources[1], sources[0]] : sources,
            attempt: attempt + 1
        };
        return Either.ofRight({ ...draw, matches });
    }
    if (outcome !== first && outcome !== second) {
        return Either.ofLeft('The winner must be one of the two players.');
    }
    matches[slot - 1] = { ...match, winner: outcome };
    const next = matches.find((entry) => entry.sources?.includes(slot));
    if (!next) {
        return Either.ofRight({ matches, champion: outcome });
    }
    const players: DrawMatch['players'] = next.sources?.[0] === slot
        ? [outcome, next.players[1]]
        : [next.players[0], outcome];
    matches[next.slot - 1] = { ...next, players };
    return Either.ofRight({ ...draw, matches });
}
