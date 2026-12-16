import { expect, it } from 'vitest';

import { defaults } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { isVersion, readVersionFile, versionHeads, type LibraryVersion } from '../../../../apps/fjordfall/src/library/library-version.ts';
import { copyWorld } from '../../../../apps/fjordfall/src/library/placement/copy-world.ts';
import { externalReferences } from '../../../../apps/fjordfall/src/library/placement/external-references.ts';
import { previewUpdates } from '../../../../apps/fjordfall/src/library/placement/preview-updates.ts';
import { createObject, createWorld, type WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
import { WorldLibrary, type WorldSlot } from '../../../../apps/fjordfall/src/world/world-library.ts';

const base = createWorld('world');
const gate: WorldObject = {
    ...createObject(base, 'gate', { x: 0, z: 1 }),
    sketch: { ...base.sketch, overrides: { 0: 1 } },
    parts: [{
        id: 'hinge',
        name: 'Door',
        blocks: [0],
        locked: false,
        hidden: false,
        pivot: 0,
        axis: 'y',
        travel: 10,
        light: '#ffff00',
        ability: 'Manual',
        clip: {
            name: 'Open',
            duration: 1,
            speed: 1,
            loop: false,
            reverse: false,
            repeat: 1,
            keys: [{ time: 0, translation: [0, 0, 0], rotation: [0, 0, 0], scale: 1 }]
        }
    }],
    abilities: { ...defaults, enabled: ['Teleport'], destination: 'portal' },
    rules: [{ id: 'press', trigger: 'Interact', actions: [{ kind: 'Start animation', target: 'self', name: 'hinge' }, { kind: 'Open', target: 'portal' }] }]
};
const portal = { ...createObject(base, 'portal', { x: 10, z: 1 }), sketch: gate.sketch };
const entry: LibraryVersion = { format: 1, id: 'original', parent: '', folder: 'Castle', kind: 'Creation', world: { ...base, objects: [gate] } };
it('requires fresh external links, even when an old id exists in the destination', () => {
    expect(isVersion(entry)).toBe(true);
    expect(externalReferences(entry.world)).toEqual(['portal']);
    expect(copyWorld(entry.world, new Map(), crypto.randomUUID.bind(crypto)).left).toBeTruthy();
    const result = copyWorld(entry.world, new Map([['portal', 'arch']]), crypto.randomUUID.bind(crypto)).right!;
    const copy = result.objects[0];
    expect(copy.id).not.toBe('gate');
    expect(copy.parts?.[0].id).not.toBe('hinge');
    expect(copy.parts?.[0].clip).toEqual(gate.parts?.[0].clip);
    expect(copy.abilities?.destination).toBe('arch');
    expect(copy.rules[0].id).not.toBe('press');
    expect(copy.rules[0].actions).toEqual([{ kind: 'Start animation', target: 'self', name: copy.parts?.[0].id }, { kind: 'Open', target: 'arch' }]);
});
it('remaps a whole game including objectives and links without changing the template', () => {
    const template = {
        ...base,
        objects: [gate, portal],
        game: {
            instructions: 'Go',
            goal: 1,
            spawn: { x: 0, z: 0 },
            teams: false,
            seconds: 0,
            objectives: [{ kind: 'Finish' as const, object: 'gate', item: '', points: 1 }]
        }
    };
    const copy = copyWorld(template, new Map(), crypto.randomUUID.bind(crypto)).right!;
    expect(copy.id).not.toBe(base.id);
    expect(copy.game?.objectives[0].object).toBe(copy.objects[0].id);
    expect(copy.objects[0].abilities?.destination).toBe(copy.objects[1].id);
    expect(copy.objects[1].id).not.toBe('portal');
    expect(template.objects[0].abilities?.destination).toBe('portal');
});
it('keeps concurrent revisions as separate heads and restores without destroying the fork', () => {
    const a = { ...entry, id: 'a', parent: entry.id };
    const b = { ...a, id: 'b' };
    const restore = { ...entry, id: 'restored', parent: a.id };
    expect(versionHeads([entry, b, a, restore]).map((version) => version.id).sort()).toEqual(['b', 'restored']);
});
it('rejects malformed nested files, authority and oversized inputs before copying', async () => {
    for (
        const value of [{ ...entry, role: 'host' }, { ...entry, format: 2 }, { ...entry, world: { ...base, objects: [{ ...gate, script: 'no' }] } }, {
            ...entry,
            world: { ...base, objects: [{ ...gate, parts: [{ ...gate.parts![0], blocks: [12] }] }] }
        }]
    ) {
        expect((await readVersionFile(new File([JSON.stringify(value)], 'bad'))).left).toBeTruthy();
    }
    expect((await readVersionFile(new File([new Uint8Array(4200000)], 'large'))).left).toBeTruthy();
});
it('saves and restores immutable named local revisions while keeping unrelated worlds separate', async () => {
    let id = 0;
    const library = new WorldLibrary({
        nextId: () => String(++id),
        now: () => 1,
        exclusive: (operation) => operation(),
        open: async () => {
            throw new Error('unexpected world overwrite');
        }
    });
    const store = new Map<string, LibraryVersion>();
    const open = async () => ({
        getEntries: async () => [...store.entries()],
        set: async (key: string, value: LibraryVersion) => {
            store.set(key, value);
        },
        close: async () => true
    });
    const original = (await library.writeVersion(open, entry)).right!;
    const second = (await library.writeVersion(open, { ...entry, world: { ...entry.world, name: 'newer' }, parent: original.id })).right!;
    const restored = (await library.writeVersion(open, { ...original, parent: second.id })).right!;
    expect(restored.id).not.toBe(original.id);
    expect((await library.readVersions(open)).right?.map((value) => value.world.name)).toEqual(['Fjordfall', 'newer', 'Fjordfall']);
    expect(versionHeads([...store.values()])).toEqual([restored]);
});

it('never writes an invalid clone or replaces a slot if a newly allocated id collides', async () => {
    const slots = new Map<string, WorldSlot>();
    const library = new WorldLibrary({
        nextId: () => base.id,
        now: () => 1,
        exclusive: (operation) => operation(),
        open: async () => ({
            get: async (id) => slots.get(id),
            getAll: async () => [...slots.values()],
            set: async (id, value) => {
                slots.set(id, value);
            },
            close: async () => true
        })
    });
    expect(await library.openWorld({ ...base, name: '' })).toBeUndefined();
    expect(slots.size).toBe(0);
    expect(await library.openWorld(base)).toEqual(base);
    expect(await library.openWorld({ ...base, name: 'Replacement' })).toBeUndefined();
    expect(slots.get(base.id)?.world.name).toBe('Fjordfall');
});

it('round trips linked collections, drafts and descriptions with independent identities', async () => {
    const world = { ...base, objects: [{ ...gate, group: 'portal' }, { ...portal, group: 'portal' }] };
    const collection = { ...entry, kind: 'Collection', description: 'Two linked pieces', world };
    expect(isVersion(collection)).toBe(true);
    expect(isVersion({ ...entry, kind: 'Draft' })).toBe(true);
    expect(isVersion({ ...collection, description: 'a'.repeat(241) })).toBe(false);
    expect(isVersion({ ...collection, world: { ...world, objects: [...world.objects, world.objects[0]] } })).toBe(false);
    expect((await readVersionFile(new File([JSON.stringify(collection)], 'x.json'))).right).toEqual(collection);
    const copies = Array.from({ length: 2 }, () => copyWorld(world, new Map(), () => crypto.randomUUID()).right!.objects);
    for (const [a, b] of copies) {
        expect(a.group).toBe(b.id);
        expect(b.group).toBe(b.id);
        expect(a.abilities?.destination).toBe(b.id);
        expect(a.rules[0].actions[1].target).toBe(b.id);
    }
    expect(copies[0][0].id).not.toBe(copies[1][0].id);
});
it('rejects allocation collisions before a collection can be pasted', () => {
    const world = { ...base, objects: [gate, portal] };
    expect(copyWorld(world, new Map(), () => 'collision').left).toBeTruthy();
});

it('detaches a standalone anchor even if its group ID matches itself', () => {
    const anchor = { ...portal, group: portal.id };
    const copy = copyWorld({ ...base, objects: [anchor] }, new Map(), () => crypto.randomUUID()).right!;
    expect(copy.objects[0].group).toBeUndefined();
});

it.each([false, true])('reconnects external actions without joining the chosen target’s group (grouped %s)', (grouped) => {
    const world = { ...base, objects: [{ ...gate, group: portal.id }] };
    expect(isVersion({ ...entry, world })).toBe(true);
    const dock = { ...portal, id: 'dock' };
    const targets = grouped
        ? [{ ...dock, group: dock.id }, { ...dock, id: 'deck', group: dock.id, x: 12 }]
        : [dock];
    const copied = copyWorld(world, new Map([[portal.id, dock.id]]), () => crypto.randomUUID()).right!.objects[0];
    expect(copied.rules[0].actions[1].target).toBe(dock.id);
    expect(copied.abilities?.destination).toBe(dock.id);
    expect(copied.group).toBeUndefined();
    expect(validateWorld({ ...base, objects: [...targets, copied] })).toEqual([]);
});

it('parks only unresolved rules when pasting into an empty world', () => {
    const source = {
        ...portal,
        rules: [{ id: 'use', trigger: 'Interact' as const, actions: [{ kind: 'Open' as const, target: 'external' }] }, {
            id: 'works',
            trigger: 'Interact' as const,
            actions: [{ kind: 'Bounce' as const, target: 'self' }]
        }]
    };
    const copied = copyWorld({ ...base, objects: [source] }, new Map(), () => crypto.randomUUID()).right!;
    expect(copied.objects[0].rules.map((rule) => rule.actions[0].kind)).toEqual(['Bounce']);
    expect(copied.objects[0].disabledRules?.[0].missing).toEqual([0]);
    expect(isVersion({ ...entry, kind: 'World', world: copied })).toBe(true);
});

it('accepts a source drawing only in a draft and checks that the layer projection matches', () => {
    const sketch = { ...base.sketch, grid: base.sketch.grid.map((_, i) => Number(!i)) };
    const draft = { ...entry, kind: 'Draft', world: { ...entry.world, sketch } };
    expect(isVersion(draft)).toBe(true);
    expect(isVersion({ ...draft, kind: 'Creation' })).toBe(false);
    const layer = { id: 'upper', name: 'Fin', visible: true, locked: false, depth: 6, offset: 0, direction: 'Front', grid: base.sketch.grid };
    expect(isVersion({ ...draft, world: { ...draft.world, sketch: { ...sketch, layers: [layer] } } })).toBe(false);
});

it('previews one, several or every pinned placement without changing local settings, targets or paths', () => {
    const original = { ...entry, world: { ...base, objects: [portal] } };
    const larger = { ...portal, name: 'Beacon', sketch: { ...portal.sketch, overrides: { 0: 1, 1: 2 } } };
    const latest = { ...original, parent: original.id, id: 'v2', world: { ...base, objects: [larger] } };
    const placed = [-7, 0, 7].map((x, i) => ({ ...portal, id: 'site' + i, x, z: 6, libraryVersion: original.id }));
    const local = {
        ...placed[0],
        name: 'North gate',
        speed: 3,
        abilities: { ...defaults, enabled: ['Move' as const], route: [{ x: 0, z: 6 }] },
        rules: [{ id: 'open', trigger: 'Interact' as const, actions: [{ kind: 'Open' as const, target: 'site2' }] }]
    };
    const world = { ...base, objects: [local, ...placed.slice(1)] };
    for (const count of [1, 2, 3]) {
        const ids = placed.slice(0, count).map((p) => p.id);
        const result = previewUpdates({ world, versions: [original, latest], target: latest, ids });
        expect(result.issues).toEqual([]);
        expect(result.world?.objects.filter((o) => o.libraryVersion === 'v2')).toHaveLength(count);
        expect(result.world?.objects[0]).toEqual({ ...local, sketch: larger.sketch, libraryVersion: 'v2' });
        expect(world.objects[0].sketch).toBe(portal.sketch);
    }
});
it('rejects stale pins, local sculpt changes and collisions without partially upgrading the selection', () => {
    const original = { ...entry, world: { ...base, objects: [portal] } };
    const latest = {
        ...original,
        parent: original.id,
        id: 'v2',
        world: { ...base, objects: [{ ...portal, sketch: { ...portal.sketch, overrides: { 0: 1, 63: 1 } } }] }
    };
    const placed = { ...portal, libraryVersion: original.id, x: 4, z: 6 };
    for (
        const other of [{ ...placed, libraryVersion: 'unrelated', x: 10 }, { ...placed, x: 10, sketch: { ...portal.sketch, overrides: { 1: 2 } } }, {
            ...placed,
            x: 5
        }]
    ) {
        const world = { ...base, objects: [placed, { ...other, id: 'another' }] };
        const result = previewUpdates({ world, versions: [original, latest], target: latest, ids: [placed.id, 'another'] });
        expect(result.issues.length).toBeGreaterThan(0);
        expect(result.world).toBeUndefined();
    }
});
it('keeps animation links when the library copy has fresh part ids and refuses to strand an animation', () => {
    const world = { ...base, objects: [{ ...gate, libraryVersion: entry.id }, portal] };
    const part = gate.parts![0];
    const updated = { ...gate, parts: [{ ...part, id: 'remapped', travel: 15 }] };
    const latest = { ...entry, parent: entry.id, id: 'v2', world: { ...base, objects: [updated] } };
    const result = previewUpdates({ world, versions: [entry, latest], target: latest, ids: ['gate'] });
    expect(result.issues).toEqual([]);
    expect(result.world?.objects[0].parts?.[0]).toEqual({ ...part, travel: 15 });
    const missing = { ...latest, world: { ...base, objects: [portal] } };
    expect(previewUpdates({ world, versions: [entry, missing], target: missing, ids: ['gate'] }).world).toBeUndefined();
});

it('keeps an already current copy in a mixed selection and flags an invalid camera mount', () => {
    const original = { ...entry, world: { ...base, objects: [portal] } };
    const model = { ...portal, sketch: { ...portal.sketch, overrides: { 1: 2 } } };
    const latest = { ...original, parent: original.id, id: 'v2', world: { ...base, objects: [model] } };
    const current = { ...model, libraryVersion: 'v2' };
    const old = { ...portal, libraryVersion: original.id, x: 3, id: 'old' };
    const request = { world: { ...base, objects: [current, old] }, versions: [original, latest], target: latest, ids: [current.id, old.id] };
    const result = previewUpdates(request);
    expect(result.issues).toEqual([]);
    expect(result.world?.objects[0]).toBe(current);
    expect(result.world?.objects[1].libraryVersion).toBe(latest.id);
    const conflict = previewUpdates({ ...request, world: { ...base, objects: [current, { ...old, camera: { block: 0, yaw: 0, pitch: 0 } }] } });
    expect(conflict.issues.join(' ')).toMatch(/camera/);
    expect(conflict.world).toBeUndefined();
});
it('does not redirect a linked animation to an unrelated part just because a copied identifier matches', () => {
    const linked = {
        ...gate,
        parts: [{ ...gate.parts![0], id: 'local' }],
        rules: [{ ...gate.rules[0], actions: [{ kind: 'Start animation' as const, target: 'self', name: 'local' }] }],
        libraryVersion: entry.id
    };
    const world = { ...base, objects: [linked, portal] };
    const replacement = { ...gate, parts: [{ ...gate.parts![0], name: 'Rotor', id: 'local' }], rules: [] };
    const latest = { ...entry, parent: entry.id, id: 'v2', world: { ...base, objects: [replacement] } };
    expect(previewUpdates({ world, versions: [entry, latest], target: latest, ids: ['gate'] }).issues.join(' ')).toMatch(/part/i);
});

it('merges independent animated surfaces on a linked update and rejects collisions on the same ink', () => {
    const source = { ...gate, surfaceEffects: { 1: 'Water', 3: 'Lights' } as const };
    const original = { ...entry, world: { ...base, objects: [source] } };
    const target = { ...entry, id: 'v2', parent: entry.id, world: { ...base, objects: [{ ...gate, surfaceEffects: { 1: 'Lava' as const } }] } };
    function update(item: WorldObject) {
        return previewUpdates({
            world: { ...base, objects: [{ ...item, libraryVersion: entry.id }, portal] },
            versions: [original, target],
            target,
            ids: ['gate']
        });
    }
    const revised = update({ ...source, surfaceEffects: { ...source.surfaceEffects, 2: 'Water' } });
    expect(revised.world?.objects[0].surfaceEffects).toEqual({ 1: 'Lava', 2: 'Water' });
    const conflict = update({ ...source, surfaceEffects: { ...source.surfaceEffects, 1: 'Lights' } });
    expect(conflict.issues.join(' ')).toMatch(/surface effect/i);
    expect(conflict.world).toBeUndefined();
    const locked = source.parts!.map((p) => ({ ...p, locked: true }));
    const pinned = { ...original, world: { ...base, objects: [{ ...source, parts: locked }] } };
    const world = { ...base, objects: [{ ...source, parts: locked, libraryVersion: pinned.id }, portal] };
    expect(previewUpdates({ world, versions: [pinned, target], target, ids: ['gate'] }).world).toBeUndefined();
});

it('updates finishes independently by paint and protects locked blocks and faces', () => {
    const glass = { transparency: 60, gloss: 12, reflection: 30 };
    const steel = { transparency: 0, gloss: 80, reflection: 65 };
    function review(original: WorldObject, placed: WorldObject, updated: WorldObject) {
        const source = { ...entry, world: { ...base, objects: [original] } };
        const target = { ...source, id: 'v2', parent: source.id, world: { ...base, objects: [updated] } };
        return previewUpdates({
            world: { ...base, objects: [{ ...placed, libraryVersion: source.id }, portal] },
            versions: [source, target],
            target,
            ids: ['gate']
        });
    }
    const local = { ...gate, paintProperties: { 2: steel } };
    const next = { ...gate, paintProperties: { 1: glass } };
    expect(review(gate, local, next).world?.objects[0].paintProperties).toEqual({ 1: glass, 2: steel });
    expect(review(gate, { ...gate, paintProperties: { 1: steel } }, next).issues.join(' ')).toMatch(/finish/i);
    expect(review(next, next, gate).world?.objects[0]).not.toHaveProperty('paintProperties');
    const locked = { ...gate, parts: gate.parts!.map((p) => ({ ...p, locked: true })), sketch: { ...gate.sketch, faceInks: { 4: 2 } } };
    for (const ink of [1, 2]) {
        expect(review(locked, locked, { ...locked, paintProperties: { [ink]: glass } }).issues.join(' ')).toMatch(/unlock/i);
    }
});
