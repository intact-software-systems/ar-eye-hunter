import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { isVersion, type LibraryVersion } from '../../../../apps/fjordfall/src/library/library-version.ts';
import { previewUpdates } from '../../../../apps/fjordfall/src/library/placement/preview-updates.ts';
import { HostPermissions } from '../../../../apps/fjordfall/src/multiplayer/host-permissions.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { computeFootprint } from '../../../../apps/fjordfall/src/world/geometry/footprint.ts';
import { inspectWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const base = createWorld('bay');
const blocky = { ...createObject(base, 'trout', { x: 0, z: 7 }), sketch: createTrout() };
const smooth = { ...blocky, surface: 'Smooth' as const };
const original = { ...base, objects: [blocky] };
const rounded = { ...base, objects: [smooth] };

it('keeps old worlds blocky and saves only an explicit smooth surface without moving collision bounds', () => {
    for (const world of [original, rounded]) {
        expect(inspectWorld(JSON.parse(JSON.stringify(world)))).toEqual({ world, issues: [] });
    }
    expect(computeFootprint(smooth)).toEqual(computeFootprint(blocky));
    for (const surface of ['Blocky', 'smooth', false, null, {}]) {
        const imported = JSON.parse(JSON.stringify({ ...base, objects: [{ ...blocky, surface }] }));
        expect(inspectWorld(imported).world).toBeUndefined();
    }
});

it('lets a designer switch surface on an unlocked creation without gaining placement access', () => {
    const host = new HostPermissions('owner', 2, (id) => id);
    host.admit('artist', false);
    host.assign('artist', { role: 'Designer', team: '' });
    expect(host.allows('artist', original, rounded)).toBe(true);
    expect(host.allows('artist', rounded, original)).toBe(true);
    expect(host.allows('artist', original, { ...base, objects: [{ ...smooth, x: 3 }] })).toBe(false);
    host.lock('trout', { owner: 'owner', team: '', drive: false, carry: false });
    expect(host.allows('artist', original, rounded)).toBe(false);
});

function upgrade(source: WorldObject, placed: WorldObject, next: WorldObject) {
    const version: LibraryVersion = { format: 1, id: 'v1', parent: '', folder: 'Fish', kind: 'Creation', world: { ...base, objects: [source] } };
    const target = { ...version, id: 'v2', parent: version.id, world: { ...base, objects: [next] } };
    expect(isVersion(target)).toBe(true);
    return previewUpdates({
        world: { ...base, objects: [{ ...placed, libraryVersion: version.id }] },
        versions: [version, target],
        target,
        ids: [placed.id]
    }).world!.objects[0];
}

it('propagates surface changes to linked placements and preserves independent local choices', () => {
    expect(upgrade(blocky, blocky, smooth).surface).toBe('Smooth');
    expect(upgrade(smooth, smooth, blocky)).not.toHaveProperty('surface');
    expect(upgrade(blocky, smooth, { ...blocky, name: 'Fin' })).toMatchObject({ surface: 'Smooth', name: 'Fin' });
    expect(upgrade(smooth, blocky, { ...smooth, name: 'Fin' })).not.toHaveProperty('surface');
});
