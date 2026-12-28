import { MeshLambertMaterial } from 'three';
import { expect, it } from 'vitest';

import { BLOCK_SIZE } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { drawingStyles } from '../../../../apps/fjordfall/src/drawing/palette.ts';
import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { resolvePaintFinish, withDrawingStyle } from '../../../../apps/fjordfall/src/materials/finishes/paint-finish.ts';
import { isFinishFile } from '../../../../apps/fjordfall/src/materials/storage/finish-file.ts';
import { withPaintFinish } from '../../../../apps/fjordfall/src/materials/surface-editor.tsx';
import { physicsFor } from '../../../../apps/fjordfall/src/play/physics/material-physics.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { CreationMesh } from '../../../../apps/fjordfall/src/scene/creations/creation-mesh.ts';
import {
    createObject,
    createWorld,
    type FjordWorld
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { inspectWorld, validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const race = instantiate(createWorld('race'), 'Race');
const bay = createWorld('bay');
const block = {
    ...createObject(bay, 'block', { x: 0, z: 7 }),
    sketch: { ...bay.sketch, depth: 1, overrides: { 0: 7 } }
};

const fur = { effect: 'None', properties: { transparency: 0, gloss: 0, reflection: 0, style: 'Fur' } } as const;
const stripe = {
    ...block,
    sketch: {
        ...block.sketch,
        overrides: { 0: 7, 1: 3 },
        faceFinishes: {
            0: { ...fur, properties: { ...fur.properties, grain: 'Up' } },
            2: { ...fur, properties: { ...fur.properties, grain: 'Left' } },
            5: { ...fur, properties: { ...fur.properties, grain: 'Right' } },
            11: { ...fur, properties: { ...fur.properties, grain: 'Right' } }
        } as const
    }
};

it('reopens directed fur on two pigments and rejects unknown directions', () => {
    const saved = JSON.parse(JSON.stringify({ ...bay, objects: [stripe] }));
    expect(inspectWorld(saved).world?.objects[0].sketch.faceFinishes).toEqual(stripe.sketch.faceFinishes);
    saved.objects[0].sketch.faceFinishes[0].properties.grain = 'Spiral';
    expect(inspectWorld(saved).world).toBeFalsy();
});

it('carries the grain of a saved face preset onto an entire ink', () => {
    const preset = { format: 'fjordfall-finish-v1', name: 'Coat', ...stripe.sketch.faceFinishes[5] };
    expect(isFinishFile(preset)).toBe(true);
    const item = withPaintFinish(block, 7, preset);
    const model = new CreationMesh(item, new MeshLambertMaterial());
    const { mesh, faces } = model.pieces[0].surface;
    expect(mesh.geometry.attributes.paintAxis.getX(faces.indexOf(5) * 4)).toBe(8);
    model.dispose();
});

it.each(['Smooth', 'Blocks'] as const)('keeps the %s grain continuous across a stripe in one byte per corner', (surface) => {
    const model = new CreationMesh(surface === 'Smooth' ? { ...stripe, surface } : stripe, new MeshLambertMaterial());
    const { mesh, faces } = model.pieces[0].surface;
    const { paintAxis } = mesh.geometry.attributes;
    expect(paintAxis.array).toBeInstanceOf(Uint8Array);
    // The axis occupies the remainder modulo three. Each direction uses the next group of three.
    for (const [address, packed] of [[0, 3], [2, 10], [4, 2], [5, 8], [11, 8]]) {
        const offset = faces.indexOf(address) * 4;
        expect(Array.from(paintAxis.array.slice(offset, offset + 4))).toEqual(Array(4).fill(packed));
    }
    model.dispose();
});

it('restores implicit paint after Original and preserves explicit zeroes across reopening', () => {
    const zeroes = { gloss: 0, reflection: 0, transparency: 0 };
    for (const draft of [block, { ...block, paintProperties: { 7: zeroes } }]) {
        const plush = withDrawingStyle(draft, 7, 'Plush');
        const saved = inspectWorld(JSON.parse(JSON.stringify({ ...bay, objects: [plush] })));
        expect.assert(saved.world);
        const original = withDrawingStyle(saved.world.objects[0], 7, undefined);
        const water = withPaintFinish(original, 7, { effect: 'Water', properties: undefined });
        expect(resolvePaintFinish(water, 7).properties.transparency).toBe(draft === block ? 16 : 0);
        expect(original).toStrictEqual(draft);
    }
});

it('renders a styled ink using the new effect until the player edits its numbers', () => {
    const plush = withDrawingStyle(block, 7, 'Plush');
    const water = withPaintFinish(plush, 7, { effect: 'Water', properties: undefined });
    const model = new CreationMesh(water, new MeshLambertMaterial());
    const { mesh, translucent } = model.pieces[0].surface;
    expect(translucent).toBe(true);
    expect(mesh.geometry.getAttribute('paintFinish').getX(0)).toBeCloseTo(.84);
    model.dispose();
});

function runRace(course: FjordWorld) {
    const play = new SoloPlay(course);
    const frames = [];
    for (let i = 0; i < 600; i++) {
        const { camera, game, speed, poses } = play.advance(1 / 60, { ...idleInput, move: 1 });
        frames.push({ camera, game, speed, poses });
    }
    return frames;
}

it('preserves the drawing, handling and race from start through finish with every cosmetic style', () => {
    const baseline = runRace(race);
    for (const style of drawingStyles) {
        const objects = race.objects.map((item) => {
            const ink = item.sketch.grid.find(Boolean)!;
            const painted = withDrawingStyle(item, ink, style);
            expect(painted.paintProperties?.[ink]?.style).toBe(style);
            expect(painted.sketch).toEqual(item.sketch);
            expect(physicsFor(painted)).toEqual(physicsFor(item));
            return painted;
        });
        const course = { ...race, objects };
        expect(validateWorld(course)).toEqual([]);
        expect(runRace(course)).toEqual(baseline);
    }
});

it.each(['Carved wood', 'Polished'] as const)('restores %s over the original optics and keeps its grain anchored on a rounded block', (style) => {
    const properties = { transparency: 17, gloss: 23, reflection: 31 };
    const draft = { ...block, paintProperties: { 7: properties } };
    const styled = withDrawingStyle(draft, 7, style);
    const saved = inspectWorld(JSON.parse(JSON.stringify({ ...bay, objects: [styled] })));
    expect.assert(saved.world);
    const restored = saved.world.objects[0];
    expect(resolvePaintFinish(restored, 7).properties).toEqual({ ...properties, style });
    expect(withDrawingStyle(restored, 7, undefined)).toEqual(draft);
    const material = new MeshLambertMaterial();
    const flat = new CreationMesh(restored, material);
    const rounded = new CreationMesh({ ...restored, surface: 'Smooth' }, material);
    const grain = (model: CreationMesh) => {
        const { position, paintAxis } = model.pieces[0].surface.mesh.geometry.attributes;
        return Array.from(paintAxis.array, (axis, i) => {
            const pair = axis === 0
                ? [position.getZ(i), position.getY(i)]
                : axis === 1
                ? [position.getX(i), position.getZ(i)]
                : [position.getX(i), position.getY(i)];
            return pair.map((value) => Math.round(value * 2 / BLOCK_SIZE));
        });
    };
    expect(grain(rounded)).toEqual(grain(flat));
    flat.dispose();
    rounded.dispose();
    material.dispose();
});

it('keeps other edits when removing style and rejects unknown finishes', () => {
    const properties = { gloss: 7, transparency: 6, reflection: 29 };
    const draft = { ...race.objects[0], surfaceEffects: { 7: 'Lights' as const }, paintProperties: { 7: properties } };
    const plush = withDrawingStyle(draft, 7, 'Plush');
    expect(withDrawingStyle(plush, 7, undefined)).toEqual(draft);
    const preset = { format: 'fjordfall-finish-v1', name: 'Bright', effect: 'Lights', properties: plush.paintProperties?.[7] };
    expect(isFinishFile(preset)).toBe(true);
    expect(isFinishFile({ ...preset, properties: { ...properties, style: 'Unknown' } })).toBe(false);
});
