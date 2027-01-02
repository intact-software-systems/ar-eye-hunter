import { deriveRallarMatchStandings } from '@shared/rallar-match/standings.ts';

/** A seat of a game and its public name, which no other seat has. */
export interface NamedSeat {
    readonly seat: number;
    readonly alias: string;
}

/** A seat's place. Equal points share a rank, and the next rank is skipped. */
export interface PlayerPlace extends NamedSeat {
    readonly points: number;
    readonly rank: number;
}

/** From the highest points down, and by name where the points are equal. `points` is in the order of `players`. */
export function computePlaces(players: readonly NamedSeat[], points: readonly number[]): readonly PlayerPlace[] {
    const rows = players.map(({ alias }, index) => ({
        participantId: alias,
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

/** Each seat's rank in seat order, as a match reports it. */
export function toSeatRanks(places: readonly PlayerPlace[]): readonly number[] {
    return places.toSorted((left, right) => left.seat - right.seat).map(({ rank }) => rank);
}
