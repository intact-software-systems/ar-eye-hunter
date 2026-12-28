import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { computeSize, computeVolume, createSketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { createHarbour, exhibitId, expandHarbour } from '../../../../apps/fjordfall/src/home/harbour.ts';
import { extrude } from '../../../../apps/fjordfall/src/library/village/village-drawing.ts';
import { createPart } from '../../../../apps/fjordfall/src/parts/part-selection.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { terrainCell } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const trout = createObject({ ...createWorld('source'), sketch: createTrout() }, 'original', { x: 0, z: 0 });

it('opens an editable cottage on a grassy island with a timber pier over the sea', () => {
    const world = createHarbour('harbour', []);
    expect(validateWorld(world)).toEqual([]);
    expect(world.name).toBe('My island');
    expect(world.objects.map((item) => item.villagePart)).toEqual(expect.arrayContaining(['Window', 'Lamp', 'Roof', 'Door']));
    expect(terrainCell(world.terrain!, { x: 4, y: -1, z: -8 })).toBe('Wood');
    expect(terrainCell(world.terrain!, { x: 4, y: -2, z: -8 })).toBe('Water');
});

it('displays three separate static copies and leaves all private portal destinations outside the world', () => {
    const source = { ...trout, sketch: extrude(['222'], 1), cargo: 'Lift' as const, libraryVersion: 'private', group: 'original' };
    const world = createHarbour('harbour', [source, source, source, source]);
    expect(validateWorld(world)).toEqual([]);
    const displays = world.objects.filter((item) => item.name === trout.name);
    expect(displays.map((item) => item.id)).toEqual([0, 1, 2].map(exhibitId));
    for (const item of displays) {
        expect(item.sketch).toEqual(source.sketch);
        expect(item.sketch.grid).not.toBe(source.sketch.grid);
        expect(item.cargo).toBeUndefined();
        expect(item.group).toBeUndefined();
        expect(item.libraryVersion).toBeUndefined();
        expect(item.rules).toEqual([]);
    }
});

it('fits the trout inside the portrait view without losing its depth or outline', () => {
    const world = createHarbour('harbour', [trout]);
    const item = world.objects.find((item) => item.id === exhibitId(0))!;
    const volume = computeVolume(item.sketch);
    const size = computeSize(volume, item.scale);
    expect(size.width).toBeLessThanOrEqual(1.2);
    expect(size.depth).toBeGreaterThan(.1);
    expect(volume.cells).toContain(15);
    expect(volume.cells).toContain(3);
});

it('offers the centre portal at spawn and the other two after walking sideways', () => {
    const world = createHarbour('harbour', [trout, { ...trout, sketch: extrude(['2'], 1) }, { ...trout, sketch: extrude(Array(64).fill('4'.repeat(64)), 16) }]);
    expect(validateWorld(world)).toEqual([]);
    const links = [0, 1, 2].map((index) => ({ object: exhibitId(index), world: 'home-' + index }));
    for (const strafe of [-1, 1]) {
        const play = new SoloPlay(world);
        play.advance(1 / 60, idleInput);
        expect(play.nearbyPortal(links)).toBe(exhibitId(0));
        const target = exhibitId(strafe < 0 ? 1 : 2);
        for (let i = 0; i < 140 && play.nearbyPortal(links) !== target; i++) {
            play.advance(1 / 60, { ...idleInput, strafe });
        }
        expect(play.nearbyPortal(links)).toBe(target);
    }
});

it('keeps face paint on a visible attached piece without revealing the hidden body', () => {
    const sketch = { ...createSketch(), depth: 1, overrides: { 0: 3, 1: 4 }, faceInks: { 5: 1, 11: 7 } };
    const part = createPart({ id: 'body', name: 'Body', light: trout.light, blocks: [0] });
    const source = { ...trout, sketch, parts: [{ ...part, hidden: true }, { ...part, id: 'wing', name: 'Wing', pivot: 1, blocks: [1] }] };
    const world = createHarbour('harbour', [source]);
    expect(validateWorld(world)).toEqual([]);
    const item = world.objects.find((item) => item.id === exhibitId(0))!;
    expect(item.parts).toBeUndefined();
    expect(computeVolume(item.sketch).count).toBe(1);
    expect(item.sketch.faceInks).toEqual({ 11: 7 });
    expect(source.sketch.faceInks).toEqual({ 5: 1, 11: 7 });
});

it('does not export hidden original art beneath a removable override', () => {
    const sketch = extrude(['12'], 1);
    const block = sketch.grid.indexOf(1);
    const part = createPart({ id: 'private', name: 'Private', light: trout.light, blocks: [block] });
    const source = { ...trout, sketch, parts: [{ ...part, hidden: true }] };
    const world = createHarbour('harbour', [source]);
    const item = world.objects.find((item) => item.id === exhibitId(0))!;
    expect(item.sketch.grid).not.toContain(1);
    expect(Object.values(item.sketch.overrides)).not.toContain(1);
    expect(computeVolume(item.sketch).count).toBe(1);
    expect(validateWorld(world)).toEqual([]);
});

it('offers an optional square with seating and a clear stage', () => {
    const island = createHarbour('square', [], { square: true, roles: [] });
    expect(island.objects.filter((item) => item.name === 'Stage')).toHaveLength(1);
    expect(island.objects.filter((item) => item.name === 'Audience')).toHaveLength(2);
    expect(validateWorld(island)).toEqual([]);
});
it('launches a miniature straight from a berth and a plane from a hangar', () => {
    const world = createHarbour('launch', [trout, trout], { square: true, roles: ['Boat', 'Fly'] });
    expect(validateWorld(world)).toEqual([]);
    for (const [index, ability] of ['Float', 'Fly'].entries()) {
        const vehicle = world.objects.find((item) => item.id === exhibitId(index))!;
        expect(vehicle.abilities?.enabled).toContain(ability);
        expect(vehicle.sketch).not.toBe(trout.sketch);
        const play = new SoloPlay(world);
        play.visitCreation(vehicle.id, .5);
        if (ability === 'Fly') {
            for (let i = 0; i < 60; i++) {
                play.advance(1 / 60, { ...idleInput, lift: 1 });
            }
        }
        const start = play.advance(1 / 60, idleInput).poses.find((p) => p.id === vehicle.id)!;
        for (let i = 0; i < 30; i++) {
            play.advance(1 / 60, { ...idleInput, move: 1 });
        }
        const end = play.advance(1 / 60, idleInput).poses.find((p) => p.id === vehicle.id)!;
        expect(Math.hypot(end.x - start.x, end.z - start.z), ability).toBeGreaterThan(.05);
    }
    expect(world.objects.filter((item) => item.name === trout.name)).toHaveLength(2);
    expect(trout.abilities).toBeUndefined();
});

it('anchors all three boat copies in water clear of the pier', () => {
    const world = createHarbour('berths', [trout, trout, trout], { square: true, roles: ['Boat', 'Boat', 'Boat'] });
    expect(validateWorld(world)).toEqual([]);
    for (const index of [0, 1, 2]) {
        const berth = world.objects.find((item) => item.id === exhibitId(index))!;
        expect(terrainCell(world.terrain!, { x: berth.x, y: -1, z: berth.z })).toBe('Water');
    }
});

it.each(['Tree', 'Rescue marker', 'Postcard'] as const)('can add or remove a %s independently of the adventure', (keepsake) => {
    const island = createHarbour('souvenir', [trout, trout, trout], { square: true, roles: [] });
    const withGift = createHarbour('souvenir', [trout, trout, trout], { square: true, roles: [], keepsake });
    expect(validateWorld(withGift)).toEqual([]);
    expect(withGift.objects.find((item) => item.id === 'keepsake')?.name).toBe(keepsake);
    expect(withGift.objects.filter((item) => item.id !== 'keepsake')).toEqual(island.objects);
    expect(withGift.game).toBeUndefined();
});

it('uses only vacant plinths when extending an existing harbour', () => {
    const world = createHarbour('ongoing', [trout]);
    const layout = { roles: ['Fly'], square: false } as const;
    expect(expandHarbour(world, [trout, trout, trout], layout)).toContain('Not enough room');
    const expanded = expandHarbour(world, [trout, trout], layout);
    if (typeof expanded === 'string') {
        throw new Error(expanded);
    }
    expect(expanded.copies).toEqual(['exhibit-1', 'exhibit-2']);
    expect(validateWorld(expanded.island)).toEqual([]);
    expect(expanded.island.objects.slice(0, world.objects.length)).toEqual(world.objects);
});

it('refuses to overwrite keepsakes or stage furniture', () => {
    const layout = { roles: [], square: true, keepsake: 'Tree' } as const;
    const world = createHarbour('home', [], layout);
    expect(expandHarbour(world, [], { ...layout, square: false })).toContain('spot is taken');
    expect(expandHarbour(world, [], { roles: [], square: true })).toContain('spot is taken');
});
