import * as THREE from 'three';
import { expect, it } from 'vitest';

import { defaults } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import {
    groundSpeed,
    proposeGait,
    proposeTravel,
    withoutGait,
    withTravelPart
} from '../../../../apps/fjordfall/src/abilities/travel/travel-design.ts';
import { computeTravelFit, travelParts } from '../../../../apps/fjordfall/src/abilities/travel/travel-parts.ts';
import { PlayObject } from '../../../../apps/fjordfall/src/play/play-object.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { isWorldShape } from '../../../../apps/fjordfall/src/world/geometry/is-world-shape.ts';

const world = createWorld('yard');
const drawing: WorldObject = {
    ...createObject(world, 'dot', { x: 0, z: 8 }),
    sketch: { ...world.sketch, grid: world.sketch.grid.map((_, i) => Number(i === 0)) }
};

it('accepts a painted walker with wings but rejects overlapping wheels, unknown steps and invalid colours', () => {
    const gait = { kind: 'Walk', tint: 0xff0077 };
    function valid(design: object) {
        return isWorldShape({ ...world, objects: [{ ...drawing, travelDesign: { version: 1, ...design } }] });
    }
    expect(valid({ gait, wings: travelParts.wings })).toBe(true);
    expect(valid({ gait, wheels: travelParts.wheels })).toBe(false);
    expect(valid({ gait: { ...gait, kind: 'Teleport' } })).toBe(false);
    expect(valid({ gait: { ...gait, tint: 0x1000000 } })).toBe(false);
});

it('swaps wheels and legs without losing the drawing, wings or personal speed', () => {
    const original = { ...drawing, travelDesign: { version: 1 as const, ...travelParts } };
    const model = proposeGait(world, original, 'Walk');
    if (typeof model === 'string') {
        throw Error(model);
    }
    expect(model.sketch).toEqual(drawing.sketch);
    expect(model.speed).toBe(drawing.speed);
    expect(model.abilities?.enabled).toContain('Drive');
    expect(model.travelDesign?.wheels).toBeUndefined();
    expect(model.travelDesign?.wings).toEqual(travelParts.wings);
    expect(model.travelDesign?.gait?.kind).toEqual('Walk');
    expect(withoutGait(model).travelDesign).toEqual({ version: 1, wings: travelParts.wings });
    const bare = withTravelPart(model, 'wings', undefined);
    expect(bare.travelDesign?.gait).toEqual(model.travelDesign?.gait);
    expect(proposeTravel(world, bare, 'Fly')).toMatchObject({ travelDesign: model.travelDesign });
    expect(proposeTravel(world, model, 'Drive')).toMatchObject({ travelDesign: original.travelDesign });
});

it('paces the steps by the actual distance to a wall, stops, then reverses', () => {
    const model = proposeGait(world, drawing, 'Walk');
    if (typeof model === 'string') {
        throw Error(model);
    }
    const wall = { ...drawing, id: 'wall', z: 2 };
    const play = new SoloPlay({ ...world, objects: [model, wall] }, model.id, { mode: 'workshop' });
    function advance(ticks: number, move: number) {
        let frame = play.advance(0, idleInput);
        for (let i = 0; i < ticks; i++) {
            frame = play.advance(1 / 60, { ...idleInput, move });
        }
        const pose = frame.poses.find((entry) => entry.id === drawing.id)!;
        expect(pose.travel?.metres).toBeCloseTo(8 - pose.z);
        return pose.z;
    }
    const moving = advance(60, 1);
    expect(moving).toBeGreaterThanOrEqual(4);
    expect(moving).toBeLessThan(8);
    const stopped = advance(180, 1);
    expect(stopped).toBeLessThan(moving);
    expect(advance(60, 1)).toBeCloseTo(stopped);
    expect(advance(60, -1)).toBeGreaterThan(stopped);
});

it('allows room for feet under even a single voxel', () => {
    const travelDesign = { version: 1, gait: { kind: 'Walk', tint: 0 } } as const;
    const fit = computeTravelFit({ width: .1, height: .1, depth: .1 }, { forward: 0, travelDesign });
    expect(fit.clearance).toBeGreaterThan(0);
    expect(fit.bounds.height).toBeGreaterThanOrEqual(.1 + fit.clearance);
    expect(fit.bounds.width).toBeGreaterThan(.1);
    expect(fit.bounds.depth).toBeGreaterThan(.1);
});

it('lifts a mounted camera with the artwork above the feet', () => {
    const camera = { block: 0, yaw: 0, pitch: 0 };
    const item = { ...drawing, scale: 2, camera };
    function height(model: WorldObject) {
        const play = new SoloPlay({ ...world, objects: [model] }, model.id, { mode: 'camera' });
        return play.advance(0, idleInput).camera.y;
    }
    const walker = { ...item, travelDesign: { version: 1, gait: { kind: 'Walk', tint: 0 } } } as const;
    expect(height(walker)).toBeGreaterThan(height(item));
});

it('raises the rideable deck and its occupant with the scaled model', () => {
    const model: WorldObject = {
        ...drawing,
        scale: 2,
        abilities: { ...defaults, enabled: ['Move'], rideable: true },
        travelDesign: { version: 1, gait: { kind: 'Walk', tint: 0 } }
    };
    const material = new THREE.MeshLambertMaterial();
    const mesh = new CreationMesh(model, material);
    try {
        const deck = new PlayObject(model).deck;
        expect.soft(deck).toBeGreaterThan(new PlayObject(drawing).deck * 2);
        expect.soft(mesh.deckHeight).toBeGreaterThan(new PlayObject(drawing).deck * 2);
        expect(deck).toBeCloseTo(mesh.deckHeight!);
    }
    finally {
        mesh.dispose();
        material.dispose();
    }
});

it.each(['Fly', 'Float'] as const)('keeps decorative legs still and preserves the speed of %s alone', (ability) => {
    const model: WorldObject = {
        ...drawing,
        abilities: { ...defaults, enabled: [ability] },
        travelDesign: { version: 1, gait: { kind: 'Walk', tint: 0 } }
    };
    const play = new SoloPlay({ ...world, objects: [model] }, model.id, { mode: 'workshop' });
    for (let i = 0; i < 55; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const frame = play.advance(0, idleInput);
    expect(groundSpeed(model)).toBe(8);
    expect(frame.poses[0].travel?.metres).toBe(0);
});

it('changes a walking drawing to a slower, lower crawl with the same paint and a wider stance on a dot', () => {
    const painted = { ...drawing, travelDesign: { version: 1, gait: { kind: 'Walk', tint: 0x3377ff } } } as const;
    const model = proposeGait(world, painted, 'Crawl');
    if (typeof model === 'string') {
        throw Error(model);
    }
    expect(isWorldShape({ ...world, objects: [model] })).toBe(true);
    expect(model.travelDesign?.gait).toEqual({ kind: 'Crawl', tint: 0x3377ff });
    const dot = { width: .1, height: .1, depth: .1 };
    const walk = computeTravelFit(dot, painted);
    const crawl = computeTravelFit(dot, model);
    expect(crawl.clearance).toBeLessThan(walk.clearance);
    expect(crawl.bounds.width).toBeGreaterThan(walk.bounds.width);
    expect(crawl.bounds.depth).toBeGreaterThan(walk.bounds.depth);
    const play = new SoloPlay({ ...world, objects: [model] }, model.id, { mode: 'workshop' });
    for (let i = 0; i < 60; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1 });
    }
    const frame = play.advance(0, idleInput);
    expect(frame.speed).toBe(2);
    expect(frame.poses[0].travel?.metres).toBeGreaterThan(1);
    expect(frame.poses[0].travel?.metres).toBeLessThanOrEqual(2);
});
