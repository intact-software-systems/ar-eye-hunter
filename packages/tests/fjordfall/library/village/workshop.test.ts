import { expect, it } from 'vitest';

import { createTrout } from '../../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createWorkshop } from '../../../../../apps/fjordfall/src/library/village/create-workshop.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { ResidentSite } from '../../../../../apps/fjordfall/src/scene/residents/resident-site.ts';
import { createTerrain } from '../../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';
import { openStudioView } from '../../../../../apps/fjordfall/src/world/studio-view.ts';
import { Workspaces } from '../../../../../apps/fjordfall/src/world/workspaces.ts';
import { inspectWorld } from '../../../../../apps/fjordfall/src/world/world-file.ts';

it.each(['Blank world', 'Fjordfall', 'Grasslands', 'cove'] as const)(
    'adds one editable workshop to %s without consuming a drawing or existing building',
    (landscape) => {
        const world = {
            ...createWorld('test'),
            sketch: createTrout(),
            ...(landscape === 'cove' ? {} : { terrain: createTerrain(landscape, 256, 715) })
        };
        const original = { ...world, objects: [createObject(world, 'Door', { x: 0, z: -4 })] };
        const draft = createObject(world, 'draft', { x: 1, z: 5 });
        const view = { ...openStudioView(original), draft, draftSource: world.sketch };
        let next = 0;
        const built = createWorkshop(original, () => String(++next));
        if (typeof built === 'string') {
            throw new Error(built);
        }
        const tabs = new Workspaces();
        expect(tabs.worldIssue(view, built)).toBeUndefined();
        tabs.record(view, built);
        expect(tabs.step({ ...view, world: built }, false)?.world).toEqual(original);
        expect(tabs.step(view, true)?.world).toEqual(built);
        const { world: restored, issues } = inspectWorld(JSON.parse(JSON.stringify(built)));
        expect(issues).toEqual([]);
        expect(restored?.sketch).toEqual(world.sketch);
        expect(restored?.objects[0]).toEqual(original.objects[0]);
        const additions = restored?.objects.slice(1) ?? [];
        expect(additions.map((item) => item.villagePart)).toEqual(
            expect.arrayContaining(['Door', 'Window', 'Wall', 'Waterwheel', 'Chimney', 'Lamp', 'Garden', 'Seat', 'Path', 'Roof'])
        );
        expect(additions.every((item) => !item.group)).toBe(true);
    }
);

it.each(['Grasslands', 'Fjordfall'] as const)('leaves the %s resident in view on entering play', (landscape) => {
    const world = { ...createWorld('home'), terrain: createTerrain(landscape, 256, 715) };
    let next = 0;
    const built = createWorkshop(world, () => String(++next));
    if (typeof built === 'string') {
        throw new Error(built);
    }
    const frame = new SoloPlay(built).advance(0, idleInput);
    expect(new ResidentSite(built).resolveSite(frame.poses)).toBeDefined();
});

it('rejects unknown village parts without guessing from names', () => {
    const world = { ...createWorld('file'), sketch: createTrout() };
    const item = { ...createObject(world, 'Wall', { x: 0, z: 2 }), name: 'Chimney' };
    expect(inspectWorld({ ...world, objects: [item] }).issues).toEqual([]);
    expect(inspectWorld(JSON.parse(JSON.stringify({ ...world, objects: [{ ...item, villagePart: 'Smoke' }] }))).world).toBeUndefined();
});

it('refuses a hillside without a level plot instead of leaving a partial building', () => {
    const edits: Record<string, 'Rock'> = {};
    for (let x = -28; x <= 28; x += 4) {
        for (let z = -28; z <= 26; z += 4) {
            edits[x + ',0,' + z] = 'Rock';
        }
    }
    const world = { ...createWorld('rocks'), terrain: { ...createTerrain('Blank world', 256, 715), edits } };
    expect(inspectWorld(world).issues).toEqual([]);
    let next = 0;
    expect(createWorkshop(world, () => String(++next))).toMatch(/flat/);
    expect(world.objects).toEqual([]);
});
