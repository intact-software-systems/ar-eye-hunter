import { describe, expect, it } from 'vitest';

import { FALLBACK_ARENA_LAYOUT, pickPickupAnchor } from '../../../packages/ar-eye-hunter/arena-layout.ts';
import {
    applyArenaEvent,
    createInitialArenaState,
    hydrateArenaSnapshot,
    spawnWeaponPickup,
    toArenaSnapshot
} from '../../../packages/ar-eye-hunter/simulation.ts';

const SEEDS = Array.from({ length: 200 }, (_, index) => index * 7919 + 1);
const DROPS_IN_AN_ARENA = 40;
const { pickupAnchors } = FALLBACK_ARENA_LAYOUT;

describe('the places where weapons drop', () => {
    it('follow the weights of the layout over many arenas', () => {
        const places = SEEDS.flatMap(placesOf);
        const totalWeight = pickupAnchors.reduce((sum, { weight = 1 }) => sum + weight, 0);
        for (const { id, weight = 1 } of pickupAnchors) {
            const share = places.filter((place) => place === id).length / places.length;
            expect(share / (weight / totalWeight), id).toBeGreaterThan(0.85);
            expect(share / (weight / totalWeight), id).toBeLessThan(1.15);
        }
    });

    it('vary within every arena', () => {
        for (const seed of SEEDS) {
            const places = placesOf(seed);
            expect(new Set(places.slice(0, 10)).size, `seed ${seed}`).toBeGreaterThanOrEqual(3);
            expect(longestRun(places), `seed ${seed}`).toBeLessThan(6);
        }
    });

    it('differ between two arenas of different seeds', () => {
        expect(new Set(SEEDS.map((seed) => placesOf(seed).join())).size).toBe(SEEDS.length);
    });

    it('are the same on a page that takes the arena over from its snapshot', () => {
        const arena = createInitialArenaState(44, 1_000);
        const next = hydrateArenaSnapshot(toArenaSnapshot(arena, 'arena', 1_000));
        expect(spawnWeaponPickup(next, 9_000).pickups).toEqual(spawnWeaponPickup(arena, 9_000).pickups);
    });

    it('are the same on every page for an AI drop, however many drops each has counted', () => {
        const arena = createInitialArenaState(44, 1_000);
        for (let revision = 1; revision <= 20; revision += 1) {
            const event = {
                id: `ai-event:${revision}`,
                kind: 'weapon-drop',
                source: 'ai',
                headline: 'Weapon drop',
                revision,
                startsAtEpochMs: 1_000,
                expiresAtEpochMs: 9_000
            } as const;
            const places = [0, 7, 12, 30].map((nextPickupSeq) => applyArenaEvent({ ...arena, nextPickupSeq }, event).pickups[0].position.join());
            expect(new Set(places).size).toBe(1);
        }
    });
});

function placesOf(seed: number): readonly string[] {
    return Array.from({ length: DROPS_IN_AN_ARENA }, (_, sequence) => pickPickupAnchor(FALLBACK_ARENA_LAYOUT, seed, sequence).id);
}

function longestRun(places: readonly string[]): number {
    let run = 0;
    return places.reduce((longest, place, index) => {
        run = place === places[index - 1] ? run + 1 : 1;
        return Math.max(longest, run);
    }, 0);
}
