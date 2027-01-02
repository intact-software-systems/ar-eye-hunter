import type { StartedRoomMatch } from '@shared-web/browser/rooms/move-list/match/room-match-state.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { deriveRallarMatchStandings } from '@shared/rallar-match/standings.ts';

import {
    beaconCountdownMs,
    beaconHeatCount,
    beaconHeatMs,
    computeBeaconPoints,
    type BeaconWord
} from '../beacon-course.ts';
import { beaconAliases } from '../beacon-protocol.ts';
import { computeBeaconHeat } from '../compute-beacon-heat.ts';
import type { BeaconCourse } from '../public-description.ts';

/** From the start of the race to the opening of heat one. */
const startCountdownMs = 10_000;
/** How long after its cutoff a heat waits for the scores of every seat. */
const scoreWaitMs = 10_000;
/** Fifty words a second, which nobody types. It keeps every sum of points exact. */
export const highestBeaconCount = beaconHeatMs / 20;

/** What a seated player adds to the race's move list: its words of a heat after the cutoff, or the end of that heat. */
export type BeaconRaceMove =
    | { readonly kind: 'score'; readonly heat: number; readonly count: number; }
    | { readonly kind: 'next'; readonly heat: number; };

export interface BeaconRacer extends RoomMoveList.Seat {
    readonly alias: string;
}

/** A place in a heat or in the race. Equal points share a rank, and the next rank is skipped. */
export interface BeaconPlace {
    readonly seat: number;
    readonly alias: string;
    readonly points: number;
    readonly rank: number;
}

export interface BeaconRaceHeat {
    readonly heat: number;
    readonly opens: number;
    readonly closes: number;
    /** From when a player can end the heat although a score is missing. */
    readonly endsFrom: number;
    /** Whether the heat has every score or was ended without one. Only then are its places final. */
    readonly closed: boolean;
    readonly words: readonly BeaconWord[];
    /** Each seat's completed words in seat order, or null while its score is missing. */
    readonly counts: readonly (number | null)[];
    readonly missingSeats: readonly number[];
    /** Ranked by this heat's points. A missing score gives none. */
    readonly standings: readonly BeaconPlace[];
}

export interface BeaconRaceReplay {
    readonly course: BeaconCourse;
    readonly players: readonly BeaconRacer[];
    readonly earlierHeats: readonly BeaconRaceHeat[];
    readonly heat: BeaconRaceHeat;
    /** Ranked by the points of all heats so far. */
    readonly standings: readonly BeaconPlace[];
    readonly isOver: boolean;
}

interface HeatScores {
    readonly opens: number;
    readonly counts: readonly (number | null)[];
}

interface RaceScores {
    readonly earlierHeats: readonly HeatScores[];
    readonly heat: HeatScores;
    readonly isOver: boolean;
}

/** The list takes any value, so each page skips what the rules do not allow, and all pages get the same race. */
export function replayBeaconRace(
    course: BeaconCourse,
    list: StartedRoomMatch,
    moves: readonly RoomMoveList.Move[]
): BeaconRaceReplay {
    const players = list.seats.map(toRacer);
    const race = moves.reduce<RaceScores>(applyRaceMove, {
        earlierHeats: [],
        heat: createHeatScores(list.openedAtEpochMs + startCountdownMs, players.length),
        isOver: false
    });
    const seed = `${list.listId}:${list.openedAtEpochMs}`;
    const earlierHeats = race.earlierHeats.map((scores, index) =>
        computeRaceHeat(players, scores, {
            heat: index + 1,
            closed: true,
            words: computeBeaconHeat(course, seed, index + 1)
        })
    );
    const position = earlierHeats.length + 1;
    const heat = computeRaceHeat(players, race.heat, {
        heat: position,
        closed: race.isOver || !race.heat.counts.includes(null),
        words: computeBeaconHeat(course, seed, position)
    });
    const points = players.map(({ seat }) => computeTotalPoints([...earlierHeats, heat], seat));
    return { course, players, earlierHeats, heat, standings: computePlaces(players, points), isOver: race.isOver };
}

/** Each seat's rank in seat order, or null while the race goes on. */
export function computeBeaconRanks(
    course: BeaconCourse,
    list: StartedRoomMatch,
    moves: readonly RoomMoveList.Move[]
): readonly number[] | null {
    const { players, standings, isOver } = replayBeaconRace(course, list, moves);
    return isOver ? players.map(({ seat }) => standings.find((place) => place.seat === seat)!.rank) : null;
}

function applyRaceMove(race: RaceScores, { seat, acceptedAtEpochMs, value }: RoomMoveList.Move): RaceScores {
    const move = toBeaconRaceMove(value);
    const { opens, counts } = race.heat;
    const position = race.earlierHeats.length + 1;
    const cutoff = opens + beaconHeatMs;
    if (race.isOver || counts[seat - 1] === undefined || move?.heat !== position) {
        return race;
    }
    const isLastHeat = position === beaconHeatCount;
    if (move.kind === 'score') {
        if (acceptedAtEpochMs < cutoff || counts[seat - 1] !== null) {
            return race;
        }
        const scored = counts.with(seat - 1, move.count);
        return { ...race, heat: { opens, counts: scored }, isOver: isLastHeat && !scored.includes(null) };
    }
    if (counts.includes(null) && acceptedAtEpochMs < cutoff + scoreWaitMs) {
        return race;
    }
    return isLastHeat ? { ...race, isOver: true } : {
        earlierHeats: [...race.earlierHeats, race.heat],
        heat: createHeatScores(acceptedAtEpochMs + beaconCountdownMs, counts.length),
        isOver: false
    };
}

function toBeaconRaceMove(value: ApiJsonValue): BeaconRaceMove | null {
    if (!isApiJsonObject(value) || typeof value.heat !== 'number') {
        return null;
    }
    const { kind, heat, count } = value;
    if (kind === 'next') {
        return hasExactKeys(value, ['kind', 'heat']) ? { kind, heat } : null;
    }
    return kind === 'score' && hasExactKeys(value, ['kind', 'heat', 'count']) && typeof count === 'number' &&
            Number.isSafeInteger(count) && count >= 0 && count <= highestBeaconCount
        ? { kind, heat, count }
        : null;
}

function createHeatScores(opens: number, seats: number): HeatScores {
    return { opens, counts: Array.from({ length: seats }, () => null) };
}

function toRacer({ seat, principalId }: RoomMoveList.Seat): BeaconRacer {
    const alias = beaconAliases[seat - 1];
    if (alias === undefined) {
        throw new TypeError('Too many Beacon Dash players');
    }
    return { seat, principalId, alias };
}

function computeRaceHeat(
    players: readonly BeaconRacer[],
    { opens, counts }: HeatScores,
    { heat, closed, words }: Pick<BeaconRaceHeat, 'heat' | 'closed' | 'words'>
): BeaconRaceHeat {
    return {
        heat,
        opens,
        closes: opens + beaconHeatMs,
        endsFrom: opens + beaconHeatMs + scoreWaitMs,
        closed,
        words,
        counts,
        missingSeats: players.map(({ seat }) => seat).filter((seat) => counts[seat - 1] === null),
        standings: computePlaces(players, counts.map((count) => computeBeaconPoints(words, count ?? 0)))
    };
}

function computeTotalPoints(heats: readonly BeaconRaceHeat[], seat: number): number {
    return heats.reduce((total, { words, counts }) => total + computeBeaconPoints(words, counts[seat - 1] ?? 0), 0);
}

/** `points` is in seat order. The names follow the alphabet by seat, so players with equal points stay in seat order. */
function computePlaces(players: readonly BeaconRacer[], points: readonly number[]): readonly BeaconPlace[] {
    const rows = players.map(({ alias, principalId }, index) => ({
        participantId: alias,
        principalId,
        sessionIds: [],
        metrics: { points: points[index] }
    }));
    return deriveRallarMatchStandings({ rows }).map(({ participantId, metrics, rank }) => ({
        seat: players.find(({ alias }) => alias === participantId)!.seat,
        alias: participantId,
        points: metrics.points,
        rank
    }));
}
