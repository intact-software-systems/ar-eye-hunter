import { MeshLambertMaterial, Vector3 } from 'three';
import { expect, it } from 'vitest';

import { AREA, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { wholeCreation } from '../../../../apps/fjordfall/src/parts/animation/animation-track.ts';
import { createClip, sampleAnimation } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { assemble, type Assembly } from '../../../../apps/fjordfall/src/parts/assembly/invention.ts';
import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { focusTool } from '../../../../apps/fjordfall/src/parts/selection-draft.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { inspectWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const world = createWorld('bay');
const blank = createSketch();
const base = { ...createObject(world, 'bird', { x: 0, z: 7 }), sketch: { ...blank, depth: 1, overrides: { 2080: 3 } } };
const wing = { ...base, id: 'copy', name: 'Wing', sketch: { ...base.sketch, overrides: { 0: 2, 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2 } } };
const request: Assembly = { base, donor: wing, side: 'Right', divisor: 1, id: 'wing' };
function attached(options: Partial<Assembly>) {
    const item = assemble({ ...request, ...options });
    if (typeof item === 'string') {
        throw Error(item);
    }
    return item;
}

it('keeps two originals intact and makes the snapped hinge work in Play after reopening', () => {
    const originals = structuredClone([base, wing]);
    const fixed = attached({ pivot: 'Fixed' });
    expect(fixed.parts![0].ability).toBe('Manual');
    expect(fixed.parts![0].clip).toBeUndefined();
    const hinged = attached({ pivot: 'Hinge' });
    const saved = inspectWorld(JSON.parse(JSON.stringify({ ...world, objects: [hinged] })));
    expect.assert(saved.world);
    const part = saved.world.objects[0].parts![0];
    expect(part).toMatchObject({ pivot: 2081, axis: 'y', ability: 'Interact', clip: { name: 'Hinge', loop: false } });
    expect(Math.abs(sampleAnimation(part.clip!, 1).rotation[1])).toBe(90);
    const play = new SoloPlay(saved.world);
    const frame = play.advance(1 / 60, { ...idleInput, interact: true });
    expect(frame.poses[0].animations.map((animation) => animation.id)).toEqual([part.id]);
    expect([base, wing]).toEqual(originals);
});

it('swings a wide front copy outward from its supported edge instead of into the base', () => {
    const support = { ...base, sketch: { ...base.sketch, overrides: { 2077: 3, 2080: 3, 2083: 3 } } };
    const part = attached({ base: support, side: 'Front', pivot: 'Hinge' }).parts![0];
    expect(part.pivot).toBe(AREA + 2077);
    expect(sampleAnimation(part.clip!, 1).rotation).toEqual([0, -90, 0]);
});

it.each([1, 2, 4] as const)('keeps a rendered wing anchored after fitting at divisor %s, rescaling and reopening', (divisor) => {
    const bird = attached({ divisor });
    const saved = inspectWorld(JSON.parse(JSON.stringify({ ...world, objects: [{ ...bird, scale: 1.5 }] })));
    expect.assert(saved.world);
    const item = saved.world.objects[0];
    const wing = item.parts![0];
    const tool = focusTool(item.id, wing);
    const material = new MeshLambertMaterial();
    const model = new CreationMesh(item, material, tool);
    const surface = model.pieces.find((piece) => piece.selected)!.surface;
    function centre(block: number) {
        const point = new Vector3();
        for (const face of [4, 5]) {
            const corner = surface.faces.indexOf(block * 6 + face) * 4;
            for (let i = 0; i < 4; i++) {
                point.add(surface.mesh.getVertexPosition(corner + i, new Vector3()));
            }
        }
        return point.divideScalar(8).applyMatrix4(surface.mesh.matrixWorld);
    }
    model.build(tool);
    const joint = centre(2081), tip = centre(wing.blocks.at(-1)!);
    const clip = createClip('Spin', wing.axis, wing.travel);
    model.build({ ...tool, pose: sampleAnimation(clip, .25) });
    expect(centre(2081).distanceTo(joint)).toBeLessThan(.00001);
    expect(centre(wing.blocks.at(-1)!).distanceTo(tip)).toBeGreaterThan(.15);
    expect(wing.blocks).toHaveLength(Math.ceil(7 / divisor));
    model.dispose();
    material.dispose();
});

it('keeps a hinge on the middle support but refuses a spin that loses contact after a quarter turn', () => {
    const hull = { ...base, sketch: { ...base.sketch, overrides: { 2080: 3, 2081: 3, 2082: 3 } } };
    const hinged = attached({ base: hull, side: 'Front', offset: [2, 0] });
    expect(hinged.parts![0].pivot).toBe(AREA + 2081);
    // At 90 degrees the strip lies on column 35, beyond the hull at 32–34.
    expect(assemble({ ...request, base: hull, side: 'Front', offset: [2, 0], pivot: 'Centre' })).toMatch(/Hinge/);
    const wheel = attached({ base: hull, side: 'Front', offset: [1, 0], pivot: 'Centre' });
    expect(wheel.parts![0].pivot).toBe(AREA + 2082);
    expect(wheel.parts![0].axis).toBe('z');
});

it.each(['Left', 'Right', 'Top', 'Bottom'] as const)('checks the spin plane on the %s side', (side) => {
    const vertical = { ...wing, sketch: { ...wing.sketch, overrides: { 0: 2, 64: 2, 128: 2, 192: 2, 256: 2 } } };
    const alongRow = side === 'Top' || side === 'Bottom';
    const donor = alongRow ? wing : vertical;
    const options = { side, donor, pivot: 'Centre' as const };
    expect(attached(options).parts![0].axis).toBe(alongRow ? 'y' : 'x');
    expect(assemble({ ...request, ...options, offset: alongRow ? [2, 0] : [0, 2] })).toMatch(/Hinge/);
});

it('keeps an end-mounted strip centred on the axle of a narrow pillar', () => {
    const pillar = { ...base, sketch: { ...base.sketch, overrides: { 1952: 3, 2016: 3, 2080: 3, 2144: 3, 2208: 3 } } };
    expect(attached({ base: pillar, pivot: 'Centre' }).parts![0]).toMatchObject({ pivot: 2084, axis: 'x' });
});

it('rejects four separated spokes that lose support between quarter turns', () => {
    const donor = { ...wing, sketch: { ...wing.sketch, overrides: { 3: 2, 192: 2, 198: 2, 387: 2 } } };
    const hull = { ...base, sketch: { ...base.sketch, overrides: { 2077: 3, 2083: 3 } } };
    expect(assemble({ ...request, base: hull, donor, side: 'Front', pivot: 'Centre' })).toMatch(/Hinge/);
});

it('uses both tangent directions, re-seats on a step and refuses floating or wrapped positions', () => {
    const hull = { ...base, sketch: { ...base.sketch, depth: 2, overrides: { 2080: 3, 2144: 3, [AREA + 2144]: 3, [AREA + 2145]: 3 } } };
    const part = attached({ base: hull, side: 'Right', offset: [1, 1] }).parts![0];
    expect(part.pivot).toBe(AREA + 2146);
    expect(assemble({ ...request, offset: [0, 1] })).toMatch(/fit/);
    expect(assemble({ ...request, offset: [0, .1] })).toMatch(/fit/);
    expect(assemble({ ...request, side: 'Front', offset: [64, -1] })).toMatch(/fit/);
});

it('keeps a hollow wheel axis in air but hinges on a real block touching a sparse surface', () => {
    const ring = { ...wing, sketch: { ...wing.sketch, overrides: { 0: 2, 1: 2, 2: 2, 64: 2, 66: 2, 128: 2, 129: 2, 130: 2 } } };
    const hull = { ...base, sketch: { ...base.sketch, overrides: { 2079: 3, 2081: 3 } } };
    const spin = attached({ base: hull, donor: ring, side: 'Front', pivot: 'Centre' }).parts![0];
    expect(spin.pivot).toBe(AREA + 2080);
    expect(spin.blocks).not.toContain(spin.pivot);
    const hinge = attached({ base: hull, donor: ring, side: 'Front' }).parts![0];
    expect([AREA + 2079, AREA + 2081]).toContain(hinge.pivot);
    expect(hinge.blocks).toContain(hinge.pivot);
});

it('nudges a top joint along width and depth while keeping exposed base artwork clear', () => {
    const face = 2080 * 6 + 2;
    const hull = { ...base, sketch: { ...base.sketch, depth: 2, overrides: { 2080: 3, [AREA + 2081]: 3 }, faceInks: { [face]: 4 } } };
    const pin = { ...wing, sketch: { ...wing.sketch, overrides: { 0: 7 } } };
    expect(assemble({ ...request, base: hull, donor: pin, side: 'Top' })).toMatch(/paint/);
    const adjusted = attached({ base: hull, donor: pin, side: 'Top', offset: [1, 1] });
    expect(adjusted.parts![0].pivot).toBe(AREA + 2017);
    expect(adjusted.sketch.faceInks?.[face]).toBe(4);
});

it('requires fixed support beside an independently bobbing joint but allows whole object motion', () => {
    const hull = { ...base, sketch: { ...base.sketch, overrides: { 2079: 3, 2080: 3 } } };
    const clip = createClip('Bob', 'y', 3);
    const joint = createPart({ id: 'joint', name: 'Joint', blocks: [2080], light: hull.light });
    const moving = { ...hull, parts: [{ ...joint, ability: 'Automatic' as const, clip }] };
    const donor = { ...wing, sketch: { ...wing.sketch, overrides: { 0: 2, 1: 2 } } };
    expect(assemble({ ...request, donor, base: moving })).toMatch(/fit/);
    expect(assemble({ ...request, donor, base: moving, pivot: 'Centre' })).toMatch(/fit/);
    const whole = { ...hull, parts: [{ ...wholeCreation(hull), id: 'whole', clip }] };
    expect(attached({ base: whole, donor }).parts![1].pivot).toBe(2081);
});

it('chooses a fixed hinge when the middle support moves independently', () => {
    const joint = createPart({ id: 'joint', name: 'Joint', blocks: [2080], light: base.light });
    const hull = {
        ...base,
        sketch: { ...base.sketch, overrides: { 2079: 3, 2080: 3, 2081: 3 } },
        parts: [{ ...joint, clip: createClip('Bob', 'y', 3) }]
    };
    expect([AREA + 2079, AREA + 2081]).toContain(attached({ base: hull, side: 'Front' }).parts![1].pivot);
});

it('mounts a rescue crane on a whale without changing either drawing', () => {
    const whale = {
        ...base,
        name: 'Whale',
        sketch: {
            ...blank,
            depth: 6,
            grid: blank.grid.map((_, cell) => {
                const x = cell % 64 - 32, y = Math.floor(cell / 64) - 32;
                return (x * x / 256 + y * y / 49 <= 1 || x < -14 && x > -22 && Math.abs(y) <= -x - 14) ? 6 : 0;
            })
        }
    };
    const crane = {
        ...wing,
        name: 'Rescue crane',
        sketch: {
            ...blank,
            depth: 2,
            grid: blank.grid.map((_, cell) => {
                const x = cell % 64, y = Math.floor(cell / 64);
                return x >= 28 && x <= 39 && y >= 25 && y <= 36 && (x <= 29 || y <= 26 || x === 39 && y <= 29) ? 3 : 0;
            })
        }
    };
    const originals = structuredClone([whale, crane]);
    const vessel = attached({ base: whale, donor: crane, side: 'Top', pivot: 'Hinge' });
    const boom = vessel.parts![0];
    expect(boom.name).toBe('Rescue crane');
    expect(Math.abs(sampleAnimation(boom.clip!, 1).rotation[0])).toBe(90);
    expect([whale, crane]).toEqual(originals);
});
