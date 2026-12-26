import { expect, it } from 'vitest';

import {
    AREA,
    computeVolume,
    createSketch,
    GRID_SIZE
} from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { editProjection, projectBlocks } from '../../../../apps/fjordfall/src/layers/projection/block-projections.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const grid = createSketch().grid.map((_, i) => {
    const x = i % GRID_SIZE;
    const y = Math.floor(i / GRID_SIZE);
    return x >= 20 && x <= 28 && y >= 20 && y <= 28 ? 3 : 0;
});
const world = { ...createWorld('shape'), sketch: { ...createSketch(), grid, depth: 7 } };
const model = { ...createObject(world, 'cheek', { x: 0, z: 0 }), forward: 2 };
const centre = 24 * GRID_SIZE + 24 + 3 * AREA;
const cheek = centre + 4;
const crown = centre - 4 * GRID_SIZE;

it('pulls one soft cheek in its own colour without moving the other side', () => {
    const view = projectBlocks(model).Right;
    const result = editProjection(model, view, { action: 'Pull', ink: 5, points: [view.blocks.indexOf(cheek)] });
    if (typeof result === 'string') {
        throw Error(result);
    }
    const { cells } = computeVolume(result.sketch);
    expect(cells[cheek + 2]).toBe(3);
    expect(cells[cheek + GRID_SIZE * 2 + 1]).toBe(3);
    expect(cells[cheek + GRID_SIZE * 2 + 2]).toBe(0);
    expect(cells[cheek + GRID_SIZE * 3 + 1]).toBe(0);
    expect(projectBlocks(result).Left.blocks).toEqual(projectBlocks(model).Left.blocks);
});

it('tapers the near side of a thin tail from above without cutting through or changing its stripe', () => {
    const thin = grid.map((ink, i) => i >= 22 * GRID_SIZE || i === 21 * GRID_SIZE + 27 ? 0 : ink);
    const tail = { ...model, sketch: { ...model.sketch, grid: thin } };
    const view = projectBlocks(tail).Top;
    const from = view.blocks.indexOf(crown);
    const result = editProjection(tail, view, { action: 'Taper', ink: 5, points: [from, from + 3] });
    if (typeof result === 'string') {
        throw Error(result);
    }
    const { cells } = computeVolume(result.sketch);
    expect(cells[crown + 1]).toBe(0);
    expect(cells[crown + GRID_SIZE + 1]).toBe(3);
    expect(cells[crown + 3]).toBe(3);
    expect(cells[crown - 2]).toBe(0);
    expect(projectBlocks(result).Bottom.blocks).toEqual(projectBlocks(tail).Bottom.blocks);
    expect(projectBlocks(result).Top.inks).toEqual(view.inks);
});

it('respects a painted near face when pulling toward negative depth', () => {
    const address = (centre - 3 * AREA) * 6 + 4;
    const painted = { ...model, sketch: { ...model.sketch, faceInks: { [address]: 4 } } };
    const view = projectBlocks(painted).Back;
    expect(editProjection(painted, view, { action: 'Pull', ink: 5, points: [40] })).toMatch(/paint/i);
});

it.each(['Pull', 'Taper'] as const)('protects face paint in the %s falloff', (action) => {
    const address = (cheek + GRID_SIZE) * 6 + 1;
    const painted = { ...model, sketch: { ...model.sketch, faceInks: { [address]: 4 } } };
    const view = projectBlocks(painted).Right;
    expect(editProjection(painted, view, { action, ink: 5, points: [view.blocks.indexOf(cheek)] })).toMatch(/paint/i);
});

it('keeps a camera attachment in the second layer of a taper', () => {
    const mounted = { ...model, camera: { block: crown + GRID_SIZE, yaw: 0, pitch: 0 } };
    const view = projectBlocks(mounted).Top;
    expect(editProjection(mounted, view, {
        action: 'Taper',
        ink: 5,
        points: [view.blocks.indexOf(crown)]
    })).toMatch(/camera/i);
});

it('stops a taper at a new ink so a painted stripe stays visible', () => {
    const striped = { ...model, sketch: { ...model.sketch, overrides: { [crown]: 6 } } };
    const view = projectBlocks(striped).Top;
    const result = editProjection(striped, view, { action: 'Taper', ink: 5, points: [view.blocks.indexOf(crown)] });
    if (typeof result === 'string') {
        throw Error(result);
    }
    const cells = computeVolume(result.sketch).cells;
    expect(cells[crown]).toBe(6);
    expect(cells[crown + 1]).toBe(0);
});

it('moves an unaffected camera and its face paint with the model when Pull grows behind it', () => {
    const address = (centre + 3 * AREA) * 6 + 5;
    const camera = { block: cheek, yaw: 0, pitch: 0 };
    const mounted = { ...model, camera, sketch: { ...model.sketch, faceInks: { [address]: 4 } } };
    const result = editProjection(mounted, projectBlocks(mounted).Back, { action: 'Pull', ink: 5, points: [40] });
    if (typeof result === 'string') {
        throw Error(result);
    }
    expect(result.camera?.block).toBe(cheek + 2 * AREA);
    expect(result.sketch.faceInks).toEqual({ [address + 12 * AREA]: 4 });
});

it('explains why Taper stops on a single layer', () => {
    const flat = { ...model, sketch: { ...model.sketch, depth: 1 } };
    const view = projectBlocks(flat).Front;
    expect(editProjection(flat, view, { action: 'Taper', ink: 5, points: [40] })).toMatch(/thinner/i);
});
