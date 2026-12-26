import { expect, it } from 'vitest';

import { abilityRules } from '../../../../../apps/fjordfall/src/abilities/ability.ts';
import { AREA, computeVolume } from '../../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { sculptStroke } from '../../../../../apps/fjordfall/src/drawing/sculpt/block-stroke.ts';
import { createVillageDrawing } from '../../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { villageParts } from '../../../../../apps/fjordfall/src/library/village/village-part.ts';
import { sampleAnimation } from '../../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { createTerrain } from '../../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { inspectWorld } from '../../../../../apps/fjordfall/src/world/world-file.ts';

const blank = { ...createWorld('village'), terrain: createTerrain('Blank world', 256, 715) };

it('keeps the gate, switch and rotating paddles working when the kit reopens', () => {
    const objects = villageParts.map((part, index) => ({ ...createVillageDrawing(blank, part), x: index * 8 - 40, z: 12 }));
    const { world, issues } = inspectWorld(JSON.parse(JSON.stringify({ ...blank, objects })));
    expect(issues).toEqual([]);
    const door = world?.objects.find((item) => item.name === 'Door');
    const lamp = world?.objects.find((item) => item.name === 'Lamp');
    const wheel = world?.objects.find((item) => item.name === 'Waterwheel');
    const rotor = wheel?.parts?.find((part) => part.ability === 'Automatic');
    if (!door || !lamp || !wheel || !rotor?.clip) {
        throw new Error('Missing working workshop parts');
    }
    expect(abilityRules(door)).toMatchObject([{ trigger: 'Interact', actions: [{ kind: 'Toggle open' }] }]);
    expect(abilityRules(lamp)).toMatchObject([{ trigger: 'Interact', actions: [{ kind: 'Light up' }] }]);
    expect(rotor.clip.loop).toBe(true);
    expect(sampleAnimation(rotor.clip, rotor.clip.duration / 4).rotation).toEqual([0, 0, 90]);
    const { cells } = computeVolume(wheel.sketch);
    expect(rotor.blocks).toContain(rotor.pivot);
    expect(rotor.blocks.every((block) => cells[block])).toBe(true);
    expect(cells[rotor.pivot - AREA]).toBeTruthy();
    expect(rotor.blocks).not.toContain(rotor.pivot - AREA);
});

it('lets a builder repaint one cottage window independently of borrowed copies', () => {
    const window = createVillageDrawing(blank, 'Window');
    const cells = computeVolume(window.sketch).cells;
    const block = cells.lastIndexOf(2);
    expect(block).toBeGreaterThan(-1);
    const sketch = sculptStroke(window.sketch, {
        shape: 'Fill',
        tool: 'Paint',
        ink: 7,
        hits: [{ block, face: 5 }],
        size: 1,
        strength: 1,
        mirror: 'Off'
    });
    if (typeof sketch === 'string') {
        throw new Error(sketch);
    }
    expect(computeVolume(sketch).cells[block]).toBe(7);
    expect(computeVolume(createVillageDrawing(blank, 'Window').sketch).cells[block]).toBe(2);
});

it('keeps the castle arch open and each copy independently repaintable', () => {
    const arch = createVillageDrawing(blank, 'Arch');
    expect(arch.solid).toBe(false);
    expect(computeVolume(arch.sketch).count).toBeGreaterThan(400);
    expect(arch.sketch.grid[32 * 64 + 32]).toBe(0);
    expect(createVillageDrawing(blank, 'Arch').sketch.grid).not.toBe(arch.sketch.grid);
});
