import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { canStopRainbowBridge, resolveRainbowBridge } from '../../../../apps/fjordfall/src/play/effects/rainbow-bridge.ts';
import { Participant } from '../../../../apps/fjordfall/src/play/participant.ts';
import { walkingFootprint } from '../../../../apps/fjordfall/src/play/physics/collision.ts';
import { computePlaySpace, type PlaySpace } from '../../../../apps/fjordfall/src/play/physics/play-space.ts';
import { PlayObject } from '../../../../apps/fjordfall/src/play/play-object.ts';
import { idleInput } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createTerrain, type TerrainMaterial } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { supportedTravel } from '../../../../apps/fjordfall/src/terrain/travel-surface.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const cove = computePlaySpace([], []);
function walk(player: Participant, space: PlaySpace, ticks: number) {
    for (let tick = 0; tick < ticks; tick++) {
        player.move({ source: { ...idleInput, move: 1 }, tail: 0, space: { ...space, floor: player.floor }, tick });
    }
}

it('crosses both ways beside the steel bridge and allows stopping only on a bank', () => {
    const point = walkingFootprint({ x: 9, z: -2 });
    const player = new Participant('solo', { point, floor: 0 });
    const aim = resolveRainbowBridge(player, cove);
    expect(aim.bridge).toMatchObject({ start: { x: 9, z: -2 }, end: { x: 9, z: -23 }, direction: 'North', length: 21, width: 2 });
    const space = { ...cove, rainbowBridge: aim.bridge };
    walk(player, space, 180);
    expect(player.pedestrian.z).toBeCloseTo(-14);
    expect(canStopRainbowBridge(player, cove)).toBe(false);
    walk(player, space, 122);
    expect(canStopRainbowBridge(player, cove)).toBe(false);
    walk(player, space, 28);
    expect(player.pedestrian.z).toBeCloseTo(-24);
    expect(canStopRainbowBridge(player, cove)).toBe(true);
    player.yaw = Math.PI;
    const back = resolveRainbowBridge(player, cove);
    expect(back.bridge?.direction).toBe('South');
    walk(player, { ...cove, rainbowBridge: back.bridge }, 330);
    expect(player.pedestrian.z).toBeCloseTo(-2);
});

it('supports only a pedestrian on the visible deck, leaving vehicles and divers alone', () => {
    const player = new Participant('solo', { point: walkingFootprint({ x: 9, z: -2 }), floor: 0 });
    const space = { ...cove, rainbowBridge: resolveRainbowBridge(player, cove).bridge };
    for (const x of [8, 10]) {
        const edge = walkingFootprint({ x, z: -14 });
        expect(supportedTravel(edge, space, false)).toBe(true);
        expect(supportedTravel(edge, space, { altitude: 0, height: 1 })).toBe(false);
        expect(supportedTravel(edge, { ...space, diving: true }, false)).toBe(false);
    }
    for (const x of [7.99, 10.01]) {
        expect(supportedTravel(walkingFootprint({ x, z: -14 }), space, false)).toBe(false);
    }
});

it('refuses the steel span, a bank beyond reach and an obstacle, including one that moves onto a cast bridge', () => {
    const player = new Participant('solo', { point: walkingFootprint({ x: 0, z: -2 }), floor: 0 });
    expect(resolveRainbowBridge(player, cove).bridge).toBeUndefined();
    player.pedestrian = walkingFootprint({ x: 9, z: 2 });
    expect(resolveRainbowBridge(player, cove).bridge).toBeUndefined();
    player.pedestrian = walkingFootprint({ x: 9, z: -2 });
    const item = createObject(createWorld('bay'), 'drawing', { x: 9, z: -14 });
    const obstacle = new PlayObject({ ...item, sketch: createTrout(), solid: true });
    const obstructed = computePlaySpace([obstacle], []);
    expect(resolveRainbowBridge(player, obstructed).bridge).toBeUndefined();
    walk(player, { ...obstructed, rainbowBridge: resolveRainbowBridge(player, cove).bridge }, 330);
    expect(player.pedestrian.z).toBeGreaterThan(-14);
    expect(player.pedestrian.z).toBeLessThan(-6);
});

it('walks across a trench without falling in, and rejects headroom blocked at the far edge', () => {
    const point = walkingFootprint({ x: 0, z: 2.5 });
    const edits: Record<string, TerrainMaterial> = {};
    for (let z = 1; z <= 3; z++) {
        edits['2,-1,' + z] = 'Air';
        edits['2,-2,' + z] = 'Air';
    }
    const terrain = { ...createTerrain('Blank world', 256, 1), edits };
    const space = { ...cove, terrain };
    const trapped = new Participant('solo', { point, floor: 0 });
    trapped.yaw = -Math.PI / 2;
    walk(trapped, space, 75);
    expect(trapped.floor).toBe(-2);
    expect(trapped.pedestrian.x).toBeLessThan(3);

    const player = new Participant('solo', { point, floor: 0 });
    player.yaw = -Math.PI / 2;
    const aim = resolveRainbowBridge(player, space);
    expect(aim.bridge).toMatchObject({ end: { x: 3.5, z: 2.5 }, direction: 'East' });
    const ceiling = { ...terrain, edits: { ...edits, '3,1,3': 'Rock' } } as const;
    expect(resolveRainbowBridge(player, { ...space, terrain: ceiling }).bridge).toBeUndefined();
    const crossing = { ...space, rainbowBridge: aim.bridge };
    walk(player, crossing, 37);
    expect(player.floor).toBe(0);
    expect(canStopRainbowBridge(player, space)).toBe(false);
    player.yaw = 0;
    walk(player, crossing, 20);
    expect(player.pedestrian.z).toBeGreaterThanOrEqual(1.5);
    expect(player.floor).toBe(0);
    player.yaw = -Math.PI / 2;
    walk(player, crossing, 38);
    expect(player.pedestrian.x).toBeCloseTo(5);
    expect(player.floor).toBe(0);
    expect(canStopRainbowBridge(player, space)).toBe(true);
    player.yaw = Math.PI / 2;
    expect(resolveRainbowBridge(player, space).bridge?.direction).toBe('West');
});

it('keeps the whole deck clear of the workshop island and steel bridge piers from either bank', () => {
    for (const [z, yaw] of [[-2, 0], [-24, Math.PI]]) {
        const player = new Participant('solo', { point: walkingFootprint({ x: -9, z }), floor: 0 });
        player.yaw = yaw;
        for (const x of [-9, -6.05, -4.7, 4.7]) {
            player.pedestrian = walkingFootprint({ x, z });
            expect(resolveRainbowBridge(player, cove).bridge).toBeUndefined();
        }
        for (const x of [-5, 5]) {
            player.pedestrian = walkingFootprint({ x, z });
            expect(resolveRainbowBridge(player, cove).bridge).toBeDefined();
        }
    }
});
