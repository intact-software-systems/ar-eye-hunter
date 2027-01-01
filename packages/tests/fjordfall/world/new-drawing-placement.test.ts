import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { beginPlacement } from '../../../../apps/fjordfall/src/world/history/build-workspace.ts';
import { WorkspaceTabs } from '../../../../apps/fjordfall/src/world/history/workspace-tabs.ts';
import { openStudioView } from '../../../../apps/fjordfall/src/world/studio-view.ts';

const cove = createWorld('cove');
const grid = [...cove.sketch.grid];
grid.fill(1, 0, 25);
const sketch = { ...cove.sketch, grid };
const home = { x: 0, z: 7.6 };
const house = createObject({ ...cove, sketch }, 'house', home);
const world = { ...cove, sketch, objects: [house] };
const draft = createObject(world, 'squid', home);
const view = { ...openStudioView(world), draftSource: sketch, draft };

it('suggests a separate full-size spot for the second drawing without committing it', () => {
    const preview = beginPlacement(new WorkspaceTabs(), view);
    expect(preview.invalid, preview.notice).toBe('');
    const pending = preview.pending!;
    expect(pending.scale ?? 1).toBe(1);
    expect(Math.hypot(pending.x - house.x, pending.z - house.z)).toBeLessThan(9);
    expect(Math.abs(pending.x - house.x) >= 2.5 || Math.abs(pending.z - house.z) >= .6).toBe(true);
    expect(world.objects).toEqual([house]);
});

it('fits a 2.5 m drawing on two-metre terraces at the largest smaller size', () => {
    const edits: Record<string, 'Rock'> = {};
    for (let x = -11; x < 12; x += 3) {
        for (let z = -2; z <= 17; z++) {
            edits[[x, 0, z].join(',')] = 'Rock';
        }
    }
    const terrain = { ...starterTerrain('Blank world'), edits };
    const preview = beginPlacement(new WorkspaceTabs(), { ...view, world: { ...world, terrain } });
    expect(preview.invalid, preview.notice).toBe('');
    expect(preview.pending?.scale).toBe(.75);
    expect(draft.scale).toBeUndefined();
});

it('preserves an invalid manual return and leaves shared placement to the room', () => {
    const tabs = new WorkspaceTabs();
    const pending = { ...draft, scale: .5, x: .2 };
    tabs.build = { placement: 'new', pending };
    expect(beginPlacement(tabs, view)).toMatchObject({ pending, invalid: 'Objects cannot overlap.' });
    expect(beginPlacement(new WorkspaceTabs('room'), view)).toMatchObject({ pending: draft, invalid: 'Objects cannot overlap.' });
});

it('leaves manual recovery available if even the smallest drawing has no level spot', () => {
    const edits: Record<string, 'Rock'> = {};
    for (let x = -11; x <= 11; x += 2) {
        for (let z = -2; z <= 17; z++) {
            if (x !== -1 || z < 9 || z > 10) {
                edits[[x, 0, z].join(',')] = 'Rock';
            }
        }
    }
    const terrain = { ...starterTerrain('Blank world'), edits };
    const preview = beginPlacement(new WorkspaceTabs(), { ...view, world: { ...world, terrain } });
    expect(preview.pending).toEqual(draft);
    expect(preview.invalid).toMatch(/overlap/);
});

it('offers air for a flying boat when the world has no open water', () => {
    const dry = { ...world, terrain: starterTerrain('Blank world') };
    const boat = setAbility(draft, 'Float', true);
    const flyingBoat = setAbility(boat, 'Fly', true);
    const preview = beginPlacement(new WorkspaceTabs(), { ...view, world: dry, draft: flyingBoat });
    expect(preview.invalid, preview.notice).toBe('');
    expect(preview.pending?.height).toBe(4);
    expect(preview.pending?.abilities).toEqual(flyingBoat.abilities);
    const grounded = beginPlacement(new WorkspaceTabs(), { ...view, world: dry, draft: boat });
    expect(grounded.invalid).toBeTruthy();
    expect(grounded.pending).toEqual(boat);
});
