import { expect, it } from 'vitest';

import { proposeGait, proposeTravel, withoutGait, withTravelPart } from '../../../../apps/fjordfall/src/abilities/travel-design.ts';
import { computeTravelFit, travelParts } from '../../../../apps/fjordfall/src/abilities/travel-parts.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createObject, createWorld, type WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { isWorldShape } from '../../../../apps/fjordfall/src/world/is-world-shape.ts';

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

it('swaps wheels and legs without losing the drawing, flight or personal speed', () => {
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
        const pose = frame.poses.find((entry) => entry.id === model.id)!;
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
