import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { proposePower } from '../../../../apps/fjordfall/src/abilities/movement-power.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { WorkspaceTabs } from '../../../../apps/fjordfall/src/world/history/workspace-tabs.ts';
import { findSpot } from '../../../../apps/fjordfall/src/world/release/find-spot.ts';
import { computePlacementPreview, openStudioView } from '../../../../apps/fjordfall/src/world/studio-view.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const island = { ...createWorld('bay'), terrain: starterTerrain('Archipelago'), sketch: createTrout() };
const bank = { x: 0, z: 6 };
const water = { x: 13.5, z: 27.5 };
const resident = createObject(island, 'trout', bank);

it.each(['Fly', 'Drive'] as const)('requires ground level when changing from %s to Walk above a bank', (control) => {
    const raised = { ...setAbility(resident, control, true), height: 4 };
    const world = { ...island, objects: [raised] };
    const walker = proposePower(world, raised, 'Walk');
    if (typeof walker === 'string') {
        throw new Error(walker);
    }
    expect(computePlacementPreview(world, 'move', { pending: walker }).invalid).toMatch(/land/i);
    expect(computePlacementPreview(world, 'move', { pending: { ...walker, height: 0 } }).invalid).toBe('');
});

it.each(['Walk', 'Crawl'] as const)('requires a bank when Drive and Float change to %s', (power) => {
    const hybrid = { ...setAbility(setAbility(resident, 'Drive', true), 'Float', true), ...water };
    const world = { ...island, objects: [hybrid] };
    const walker = proposePower(world, hybrid, power);
    if (typeof walker === 'string') {
        throw new Error(walker);
    }
    expect(computePlacementPreview(world, 'move', { pending: walker }).invalid).toMatch(/land/i);
    expect(computePlacementPreview(world, 'move', { pending: { ...walker, ...bank } }).invalid).toBe('');
});

it.each(['Drive', 'Fly'] as const)('requires water when a floating resident loses %s', (control) => {
    const hybrid = setAbility(setAbility(resident, control, true), 'Float', true);
    const world = { ...island, objects: [hybrid] };
    const boat = setAbility(hybrid, control, false);
    expect(computePlacementPreview(world, 'move', { pending: hybrid }).invalid).toBe('');
    expect(computePlacementPreview(world, 'move', { pending: boat }).invalid).toMatch(/water/i);
    expect(computePlacementPreview(world, 'move', { pending: { ...boat, ...water } }).invalid).toBe('');
});

it.each(['Drive', 'Walk', 'Crawl'] as const)('blocks %s in open water on new placement and a plain Build move', (power) => {
    const traveller = proposePower(island, resident, power);
    if (typeof traveller === 'string') {
        throw new Error(traveller);
    }
    const pending = { ...traveller, x: -6.5, z: -9.5 };
    expect.soft(computePlacementPreview(island, 'new', { pending }).invalid).toMatch(/land/i);
    for (const source of [resident, traveller]) {
        expect.soft(computePlacementPreview({ ...island, objects: [source] }, 'move', { pending }).invalid).toMatch(/land/i);
    }
    expect(computePlacementPreview(island, 'new', { pending: traveller }).invalid).toBe('');
});

it('requires water for a new float and a powered move without changing shared, grouped or unchanged homes', () => {
    const dry = { ...island, terrain: starterTerrain('Blank world') };
    const pending = { ...setAbility(resident, 'Float', true), x: 9, z: -1 };
    expect.soft(computePlacementPreview(dry, 'new', { pending }).invalid).toMatch(/water/i);
    const world = { ...dry, objects: [resident] };
    expect.soft(computePlacementPreview(world, 'move', { pending }).invalid).toMatch(/water/i);
    const view = openStudioView(world);
    const saved = {
        ...new WorkspaceTabs().snapshot(view),
        mode: 'Build' as const,
        selected: resident.id,
        placement: 'move' as const,
        pending
    };
    expect(new WorkspaceTabs().restore(view, saved).invalid).toMatch(/water/i);
    expect(new WorkspaceTabs('room').restore(view, saved).invalid).toBe('');
    expect(computePlacementPreview(dry, 'new', { pending, shared: true }).invalid).toBe('');
    expect(computePlacementPreview(dry, 'copy', { pending, companions: [{ ...resident, id: 'other' }] }).invalid).toBe('');
    const unchanged = { ...dry, objects: [pending] };
    expect(computePlacementPreview(unchanged, 'move', { pending: { ...pending, name: 'Skiff' } }).invalid).toBe('');
});

it('rechecks the waterline when turning a boat at the same coordinates', () => {
    const boat = { ...setAbility(resident, 'Float', true), x: -18, z: -14.5, turns: 0 };
    const world = { ...island, objects: [boat] };
    expect(computePlacementPreview(island, 'new', { pending: boat }).invalid).toBe('');
    const turned = { ...boat, turns: 1 };
    expect(computePlacementPreview(world, 'move', { pending: turned }).invalid).toMatch(/water/i);
});

it.each(['Drive', 'Float'] as const)('allows Fly with %s at an Air spot until flight is removed', (power) => {
    const hybrid = setAbility(setAbility(resident, power, true), 'Fly', true);
    const pending = findSpot(island, { pending: hybrid }, 'Air');
    if (typeof pending === 'string') {
        throw Error(pending);
    }
    const world = { ...island, objects: [pending] };
    expect(pending.height).toBe(4);
    expect(validateWorld(world)).toEqual([]);
    expect.soft(computePlacementPreview(island, 'new', { pending }).invalid).toBe('');
    expect.soft(computePlacementPreview({ ...island, objects: [hybrid] }, 'move', { pending }).invalid).toBe('');
    const grounded = setAbility(pending, 'Fly', false);
    expect(computePlacementPreview(world, 'move', { pending: grounded }).invalid).toMatch(power === 'Drive' ? /land/i : /water/i);
    const wrongSurface = { ...hybrid, ...(power === 'Drive' ? water : bank), height: 0 };
    expect(computePlacementPreview(island, 'new', { pending: wrongSurface }).invalid).toMatch(power === 'Drive' ? /land/i : /water/i);
});
