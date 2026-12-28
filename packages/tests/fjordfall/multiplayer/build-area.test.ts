import { expect, it } from 'vitest';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { HostPermissions } from '../../../../apps/fjordfall/src/multiplayer/host-permissions.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const base = createWorld('restricted');
const terrain = createTerrain('Highlands', 256, 4);
const west = { ...createObject(base, 'west', { x: -5, z: 0 }), sketch: createTrout() };
const east = { ...west, x: 5, id: 'east' };
const world = { ...base, terrain, objects: [west, east] };

function limited() {
    const access = new HostPermissions('host', 3, () => 'account');
    access.admit('guest', false);
    access.setArea('guest', 'West half');
    return access;
}

it('requires both the original and proposed footprint inside the assigned half', () => {
    const access = limited();
    const allowed = (objects: typeof world.objects) => access.allows('guest', world, { ...world, objects });
    expect(allowed([{ ...west, x: -6 }, east])).toBe(true);
    expect(allowed([east])).toBe(true);
    expect(allowed([west, east, { ...west, id: 'copy', x: -12 }])).toBe(true);
    expect(allowed([west])).toBe(false);
    expect(allowed([west, { ...east, x: -10 }])).toBe(false);
    expect(allowed([{ ...west, x: -0.1 }, east])).toBe(false);
    expect(allowed([west, east, { ...east, id: 'copy', x: 12 }])).toBe(false);
    expect(access.allows('host', world, base)).toBe(true);
    access.depart('guest');
    access.admit('again', false);
    expect(access.area('again')).toBe('West half');
    access.setArea('again', 'East half');
    expect(access.allows('again', world, { ...world, objects: [west] })).toBe(true);
    expect(access.allows('again', world, { ...world, objects: [east] })).toBe(false);
});

it('keeps global settings and outside terrain intact while allowing local edits and shared drawing', () => {
    const access = limited();
    const edited = { ...world, terrain: { ...terrain, edits: { '-1,0,2': 'Rock' as const } } };
    const outside = { ...world, terrain: { ...terrain, edits: { '0,0,2': 'Rock' as const } } };
    expect(access.allows('guest', world, edited)).toBe(true);
    expect(access.allows('guest', edited, world)).toBe(true);
    expect(access.allows('guest', world, outside)).toBe(false);
    expect(access.allows('guest', outside, world)).toBe(false);
    expect(access.allows('guest', world, { ...world, terrain: { ...terrain, night: true } })).toBe(false);
    expect(access.allows('guest', world, { ...world, name: 'Changed' })).toBe(false);
    expect(access.allows('guest', world, { ...world, sketch: createTrout() })).toBe(true);
    access.setArea('guest', 'Near spawn');
    expect(access.allows('guest', world, outside)).toBe(true);
    expect(access.allows('guest', world, { ...world, objects: [west, { ...east, z: 25 }] })).toBe(false);
    access.setArea('guest', 'Anywhere');
    expect(access.allows('guest', world, { ...world, name: 'Changed' })).toBe(true);
});

it('protects world order and blocks adding controls for a creation across the boundary', () => {
    const access = limited();
    const switchBox = { ...west, rules: [{ id: 'button', trigger: 'Interact' as const, actions: [{ kind: 'Open' as const, target: east.id }] }] };
    const connected = { ...world, objects: [switchBox, east] };
    expect.soft(access.allows('guest', world, { ...world, objects: [east, west] })).toBe(false);
    expect.soft(access.allows('guest', world, connected)).toBe(false);
    expect(access.allows('guest', connected, { ...connected, objects: [{ ...switchBox, name: 'New paint' }, east] })).toBe(true);
    const local = { ...east, x: -12 };
    expect(access.allows('guest', { ...world, objects: [west, local] }, { ...world, objects: [switchBox, local] })).toBe(true);
});
