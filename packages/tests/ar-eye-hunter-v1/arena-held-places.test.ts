import { describe, expect, it } from 'vitest';

import type { PlayerArenaState, Vec3Tuple } from '@ar-eye-hunter/arena-contracts.ts';
import { createInitialVitalsState } from '@ar-eye-hunter/arena-player-state.ts';
import { createInitialLoadoutState } from '@ar-eye-hunter/arena-weapons.ts';
import {
    ArenaHeldPlaces,
    HELD_PLACES_PER_PLAYER,
    SHOWN_PLACE_REACH_MS
} from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/arena-held-places.ts';

const START = 10_000;

interface Held {
    readonly seq: number;
    readonly atMs: number;
    readonly respawnedAtEpochMs?: number;
    readonly directorEpoch?: number;
}

describe('the places a director holds', () => {
    it('gives the place held when the reach began for an older one, also when that place came before the reach', () => {
        const places = recordPlaces([{ seq: 1, atMs: 0 }, { seq: 2, atMs: 100 }, { seq: 3, atMs: 200 }]);

        const atBound = 100 + SHOWN_PLACE_REACH_MS;
        expect(getShown(places, 1, { seq: 3, atMs: atBound - 1 })).toEqual(toPlace(1));
        expect(getShown(places, 1, { seq: 3, atMs: atBound })).toEqual(toPlace(2));
        expect(getShown(places, 1, { seq: 3, atMs: atBound + 99 })).toEqual(toPlace(2));
        expect(getShown(places, 1, { seq: 3, atMs: atBound + 100 })).toEqual(toPlace(3));
        expect(getShown(places, 1, { seq: 3, atMs: 60_000 })).toEqual(toPlace(3));
    });

    it('gives the point between the places before and after one that did not reach the director, by their numbers', () => {
        // Relayed positions come at most ten a second, while a neighbor of the player is shown twenty.
        const places = recordPlaces([{ seq: 1, atMs: 0 }, { seq: 3, atMs: 50 }, { seq: 7, atMs: 60 }]);
        expect(getShown(places, 2, { seq: 7, atMs: 110 })).toEqual([2, 1.72, 0]);
        expect(getShown(places, 4, { seq: 7, atMs: 110 })).toEqual([4, 1.72, 0]);
    });

    it('starts such a point from no place older than the one held when the reach began', () => {
        const places = recordPlaces([{ seq: 1, atMs: 0 }, { seq: 5, atMs: 100 }, { seq: 9, atMs: 200 }]);
        const atBound = 100 + SHOWN_PLACE_REACH_MS;
        expect(getShown(places, 3, { seq: 9, atMs: atBound - 1 })).toEqual([3, 1.72, 0]);
        expect(getShown(places, 3, { seq: 9, atMs: atBound })).toEqual(toPlace(5));
        expect(getShown(places, 7, { seq: 9, atMs: atBound })).toEqual([7, 1.72, 0]);
    });

    it('gives no point between a place from before a player\'s return and one after it', () => {
        const places = recordPlaces([{ seq: 1, atMs: 0 }, { seq: 5, atMs: 40, respawnedAtEpochMs: 77 }]);
        expect(getShown(places, 3, { seq: 5, atMs: 50, respawnedAtEpochMs: 77 })).toEqual(toPlace(5));
    });

    it('knows no place for a seq that is missing, no whole number or not held yet', () => {
        const places = recordPlaces([{ seq: 1, atMs: 0 }, { seq: 3, atMs: 100 }]);
        // The seq comes from another page unchecked.
        for (const shownSeq of [undefined, null, '1', '', false, 1.5, Number.NaN, 4] as (number | undefined)[]) {
            expect(getShown(places, shownSeq, { seq: 3, atMs: 110 })).toBeUndefined();
        }
        expect(getShown(new ArenaHeldPlaces(), 1, { seq: 1, atMs: 0 })).toBeUndefined();
    });

    it('starts anew when a player comes back, before and after its first position since', () => {
        const places = recordPlaces([{ seq: 1, atMs: 0 }, { seq: 2, atMs: 20 }]);
        const returned = { seq: 2, atMs: 40, respawnedAtEpochMs: 77 };
        expect(getShown(places, 1, returned)).toBeUndefined();

        record(places, { ...returned, seq: 3 });
        expect(getShown(places, 1, { ...returned, seq: 3 })).toEqual(toPlace(3));
    });

    it('starts anew when the page directs the room again after another page did', () => {
        const places = recordPlaces([{ seq: 1, atMs: 0, directorEpoch: 1 }]);
        expect(getShown(places, 1, { seq: 50, atMs: 5_000, directorEpoch: 3 })).toBeUndefined();

        record(places, { seq: 51, atMs: 5_010, directorEpoch: 3 });
        expect(getShown(places, 1, { seq: 51, atMs: 5_020, directorEpoch: 3 })).toEqual(toPlace(51));
    });

    it('starts anew when a player\'s positions count from the start again', () => {
        const places = recordPlaces([{ seq: 80, atMs: 0 }, { seq: 1, atMs: 50 }]);
        expect(getShown(places, 0, { seq: 1, atMs: 60 })).toEqual(toPlace(1));
        expect(getShown(places, 80, { seq: 1, atMs: 60 })).toBeUndefined();
    });

    it('forgets a player the arena no longer holds', () => {
        const places = recordPlaces([{ seq: 1, atMs: 0 }]);
        const other = { ...toPlayer({ seq: 1, atMs: 10 }), sessionId: 'other' };
        places.record({ player: other, players: [other], directorEpoch: 1, nowMonotonicMs: START + 10 });
        expect(getShown(places, 1, { seq: 1, atMs: 20 })).toBeUndefined();
    });

    it('keeps the newest places of a burst and goes back less far for it', () => {
        const burst = Array.from({ length: HELD_PLACES_PER_PLAYER * 3 }, (_, index) => ({ seq: index + 1, atMs: index }));
        const newest = burst.at(-1)!;
        const places = recordPlaces(burst);
        expect(getShown(places, 1, newest)).toEqual(toPlace(newest.seq - HELD_PLACES_PER_PLAYER + 1));
        expect(getShown(places, newest.seq, newest)).toEqual(toPlace(newest.seq));
    });
});

function recordPlaces(held: readonly Held[]): ArenaHeldPlaces {
    const places = new ArenaHeldPlaces();
    held.forEach((entry) => record(places, entry));
    return places;
}

function record(places: ArenaHeldPlaces, held: Held): void {
    const player = toPlayer(held);
    places.record({ player, players: [player], directorEpoch: held.directorEpoch ?? 1, nowMonotonicMs: START + held.atMs });
}

/** `target` is the player as the director holds it when the shot arrives. */
function getShown(places: ArenaHeldPlaces, shownSeq: number | undefined, target: Held): Vec3Tuple | undefined {
    return places.getShown({
        target: toPlayer(target),
        shownSeq,
        directorEpoch: target.directorEpoch ?? 1,
        nowMonotonicMs: START + target.atMs
    });
}

function toPlayer({ seq, atMs, respawnedAtEpochMs }: Held): PlayerArenaState {
    return {
        sessionId: 'target',
        username: 'target',
        color: '#00ffaa',
        score: 0,
        position: toPlace(seq),
        rotation: [0, 0, 0],
        vitals: { ...createInitialVitalsState(), respawnedAtEpochMs },
        loadout: createInitialLoadoutState(),
        seq,
        updatedAtEpochMs: START + atMs
    };
}

function toPlace(seq: number): Vec3Tuple {
    return [seq, 1.72, 0];
}
