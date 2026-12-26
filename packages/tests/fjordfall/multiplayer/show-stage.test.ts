import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { computeVolume, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { suggestFace } from '../../../../apps/fjordfall/src/drawing/face/suggest-face.ts';
import { starter } from '../../../../apps/fjordfall/src/drawing/guide/starters.ts';
import { projectBlocks, resolveDrawingSide } from '../../../../apps/fjordfall/src/layers/projection/block-projections.ts';
import { extrude } from '../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { HostPermissions } from '../../../../apps/fjordfall/src/multiplayer/host-permissions.ts';
import { showStage } from '../../../../apps/fjordfall/src/multiplayer/show-stage.ts';
import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { hasSoloDesign } from '../../../../apps/fjordfall/src/world/solo-design.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const original = createObject({ ...createWorld('private'), sketch: createTrout() }, 'private-fish', { x: 8, z: -5 });

it('only copies visible art and replaces identifying details and behaviour', () => {
    const sketch = extrude(['42'], 1);
    const block = sketch.grid.indexOf(4);
    const part = createPart({ id: 'private-part', name: 'private', light: original.light, blocks: [block] });
    const source: WorldObject = {
        ...original,
        sketch,
        name: 'private-name',
        libraryVersion: 'private-version',
        group: 'private-group',
        parts: [{ ...part, hidden: true }],
        camera: { block: block + 1, yaw: 0, pitch: 0 },
        rules: [{ id: 'private-rule', trigger: 'Interact', actions: [{ kind: 'Open', target: 'other' }] }]
    };
    const before = structuredClone(source);
    const stage = showStage(source);
    expect(validateWorld(stage)).toEqual([]);
    expect(stage.name).toBe('Show stage');
    expect(stage.sketch).toEqual(createSketch());
    expect(stage.objects).toHaveLength(1);
    const [star] = stage.objects;
    expect(star.camera).toBeUndefined();
    expect(JSON.stringify(stage)).not.toContain('private');
    expect(star.sketch.grid).not.toContain(4);
    const volume = computeVolume(star.sketch);
    expect(volume.cells).toContain(2);
    expect(volume.count).toBe(1);
    expect(source).toEqual(before);
});

it('paints the smile on visible front faces without sharing the private mount or changing the drawing', () => {
    const drawing = { ...original, sketch: extrude(Array(5).fill('2222222'), 2) };
    const faceDesign = { ...suggestFace(drawing)!, style: 'Pair', mouth: 'Smile' } as const;
    const source = { ...drawing, faceDesign };
    const before = structuredClone(source);
    const stage = showStage(drawing, source);
    expect(hasSoloDesign(stage)).toBe(false);
    expect(validateWorld(stage)).toEqual([]);
    const [plain, smiling] = stage.objects;
    expect(plain.sketch).toEqual(drawing.sketch);
    expect(computeVolume(smiling.sketch).cells).toEqual(computeVolume(plain.sketch).cells);
    const view = projectBlocks(smiling)[resolveDrawingSide(smiling.forward)];
    const pixels = view.inks.map((ink) => ink === 2 ? '.' : '#').join('');
    expect(pixels.match(/.{7}/g)).toEqual(['.......', '.#...#.', '.......', '..#.#..', '...#...']);
    expect(source).toEqual(before);
});

it.each([starter(['YYYY', 'YYYY', 'YYYY']), extrude(['222', '222', '222'], 1)])(
    'fits a pair and smile on a small rectangle and skips a hidden mount',
    (sketch) => {
        const drawing = { ...original, sketch };
        const faceDesign = { ...suggestFace(drawing)!, style: 'Pair', mouth: 'Smile' } as const;
        const block = Math.floor(faceDesign.face / 6);
        const part = createPart({ id: 'secret', name: 'private', light: original.light, blocks: [block] });
        const source = { ...drawing, faceDesign };
        const stage = showStage(source, { ...source, parts: [{ ...part, hidden: true }] });
        const [visible, hidden] = stage.objects;
        expect(Object.keys(visible.sketch.faceInks ?? {})).toHaveLength(5);
        expect(hidden.sketch.faceInks).toBeUndefined();
        expect(hasSoloDesign(stage)).toBe(false);
        expect(validateWorld(stage)).toEqual([]);
    }
);

it('lets both players perform from spawn and hear both drawings on their phones', () => {
    const stage = showStage(original, { ...original, sketch: extrude(Array(64).fill('5'.repeat(64)), 16) });
    expect(validateWorld(stage)).toEqual([]);
    const play = new SoloPlay(stage);
    const access = new HostPermissions('host', 2, () => 'visitor', 'Play together');
    play.access = access;
    access.admit('guest', false);
    function step(interact: boolean) {
        const input = { ...idleInput, aspect: 320 / 568, interact };
        return play.advanceRoom(1 / 60, new Map([['host', input], ['guest', input]]));
    }
    const start = step(false);
    expect([...start.values()].map((frame) => frame.prompt).sort()).toEqual(['Interact with Moon', 'Interact with Star']);
    for (const frame of step(true).values()) {
        expect(new Set(frame.sounds).size).toBe(2);
        expect(frame.poses.filter((pose) => pose.animations.length)).toHaveLength(2);
    }
});
