import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { AREA, computeVolume } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { sculptStroke } from '../../../../apps/fjordfall/src/drawing/sculpt/block-stroke.ts';
import { createLandmarkDrawing } from '../../../../apps/fjordfall/src/library/gallery/create-landmark-drawing.ts';
import { sampleAnimation } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { fjordLandmarks } from '../../../../apps/fjordfall/src/scene/landscape/landmarks/fjord-landmarks.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import {
    createObject,
    createWorld,
    placeObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { openStudioView, updateStudioView } from '../../../../apps/fjordfall/src/world/studio-view.ts';
import { Workspaces } from '../../../../apps/fjordfall/src/world/workspaces.ts';
import { inspectWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const blank = { ...createWorld('blank'), terrain: createTerrain('Blank world', 256, 715) };
it('fits every landscape drawing together in a portable Blank world with working motors', () => {
    const objects = Object.values(fjordLandmarks).flat().map((name, index) => ({
        ...createLandmarkDrawing(blank, name),
        x: index % 6 * 8 - 20,
        z: Math.floor(index / 6) * 8 - 12
    }));
    const { world, issues } = inspectWorld(JSON.parse(JSON.stringify({ ...blank, objects })));
    expect(issues).toEqual([]);
    expect(world?.objects).toHaveLength(22);
    for (const name of ['Windmill', 'Turbine']) {
        const drawing = world?.objects.find((item) => item.name === name);
        const rotor = drawing?.parts?.find((part) => part.ability === 'Automatic');
        if (!drawing || !rotor?.clip) {
            throw new Error('Missing motor on ' + name);
        }
        expect(rotor.blocks).toContain(rotor.pivot);
        expect(rotor.clip.loop).toBe(true);
        expect(sampleAnimation(rotor.clip, rotor.clip.duration / 4).rotation).toEqual([0, 0, 90]);
        const { cells } = computeVolume(drawing.sketch);
        const front = (drawing.sketch.depth - 1) * AREA;
        expect(rotor.blocks.every((block) => block >= front && cells[block])).toBe(true);
        expect(cells[rotor.pivot - AREA]).toBeTruthy();
    }
});

it('can fill the blue gate and place the boathouse while keeping a separate drawing and draft', () => {
    const world = { ...blank, sketch: createTrout() };
    const draft = createObject(world, 'trout', { x: 1, z: 2 });
    const view = { ...openStudioView(world), mode: 'Build' as const, draft, draftSource: world.sketch };
    const house = createLandmarkDrawing(world, 'Boathouse');
    const tabs = new Workspaces();
    const preview = updateStudioView(view, tabs.beginCollection(view, [house]));
    expect(preview.draft).toEqual(draft);
    expect(preview.pending).toEqual(house);
    const gate = house.sketch.grid.indexOf(6);
    expect(gate).toBeGreaterThan(-1);
    const block = (house.sketch.depth - 1) * AREA + gate;
    const sketch = sculptStroke(house.sketch, {
        shape: 'Fill',
        tool: 'Paint',
        ink: 5,
        hits: [{ block, face: 5 }],
        size: 1,
        strength: 1,
        mirror: 'Off'
    });
    if (typeof sketch === 'string') {
        throw new Error(sketch);
    }
    const placed = placeObject(world, { ...house, sketch }, preview.placement);
    const restored = inspectWorld(JSON.parse(JSON.stringify(placed))).world;
    if (!restored) {
        throw new Error('Painted drawing did not reopen');
    }
    expect(restored.sketch).toEqual(world.sketch);
    expect(computeVolume(restored.objects[0].sketch).cells[block]).toBe(5);
    expect(computeVolume(house.sketch).cells[block]).toBe(6);
});
