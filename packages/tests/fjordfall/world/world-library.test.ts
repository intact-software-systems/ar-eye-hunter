import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { defaultBehavior } from '../../../../apps/fjordfall/src/play/autonomy.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import { WorldLibrary, type WorldSlot } from '../../../../apps/fjordfall/src/world/world-library.ts';

it('keeps a stale save from reporting success and recovers from quota errors', async () => {
    const first = Promise.withResolvers<void>();
    const stored = new Map<string, WorldSlot>();
    const library = new WorldLibrary({
        now: () => 1,
        nextId: () => 'draft',
        exclusive: (operation) => operation(),
        open: async () => ({
            get: async (id) => stored.get(id),
            getAll: async () => [...stored.values()],
            close: async () => true,
            set: async (id, slot) => {
                if (slot.world.name === 'Full') {
                    throw new Error('quota');
                }
                await first.promise;
                stored.set(id, slot);
            }
        })
    });
    const events: string[] = [];
    const world = library.create();
    const saving = library.save(world, (event) => events.push(event));
    const rejected = library.save({ ...world, name: 'Full' }, (event) => events.push(event));
    first.resolve();
    await Promise.all([saving, rejected]);
    expect(events).toEqual(['Saving', 'Saving', 'Retry']);
    expect(stored.get('draft')?.world).toEqual(world);
    await library.save({ ...world, name: 'New' }, (event) => events.push(event));
    expect(events.at(-1)).toBe('Saved');
    expect(stored.get('draft')?.world.name).toBe('New');
    await library.dispose();
});

it('closes each store once even when disposal races startup', async () => {
    const release = Promise.withResolvers<void>();
    let closes = 0;
    function openLibrary() {
        return new WorldLibrary({
            now: () => 1,
            nextId: () => 'draft',
            exclusive: (operation) => operation(),
            open: async () => {
                await release.promise;
                return {
                    get: async () => undefined,
                    getAll: async () => [],
                    set: async () => {},
                    close: async () => {
                        closes++;
                        return true;
                    }
                };
            }
        });
    }
    const first = openLibrary();
    const starting = first.readSlots();
    await first.dispose();
    release.resolve();
    expect(await starting).toEqual({ worlds: [], recovery: [] });
    const second = openLibrary();
    await second.readSlots();
    await second.dispose();
    await second.dispose();
    expect(closes).toBe(2);
});

it('opens healthy worlds and preserves a rejected movement cycle for recovery', async () => {
    const old = createWorld('old');
    const makeSeeker = (id: string, x: number, target: string) => {
        const item = createObject(old, id, { x, z: 5 });
        return { ...item, sketch: createTrout(), behavior: { ...defaultBehavior(item), kind: 'Seek' as const, target } };
    };
    const cycle = { ...old, objects: [makeSeeker('first', 0, 'second'), makeSeeker('second', 8, 'first')] };
    const slots = new Map<string, WorldSlot>([
        ['first', { world: createWorld('first'), savedAt: 1 }],
        ['old', { world: cycle, savedAt: 3 }],
        ['latest', { world: createWorld('latest'), savedAt: 2 }]
    ]);
    const nextId = () => 'empty';
    const library = new WorldLibrary({
        nextId,
        now: () => 4,
        exclusive: (operation) => operation(),
        open: async () => ({
            get: async (id) => slots.get(id),
            getAll: async () => [...slots.values()],
            set: async (id, slot) => {
                slots.set(id, slot);
            },
            close: async () => true
        })
    });
    const studio = new Studio({ library, nextId });
    await studio.files.start();
    expect(studio.snapshot().world.id).toBe('latest');
    expect(studio.snapshot().worlds.map((world) => world.id)).toEqual(['latest', 'first']);
    expect(studio.snapshot().notice).toContain('Worlds');
    expect(JSON.parse(studio.files.recovery[0])).toEqual(cycle);
    await studio.files.switchWorld('first');
    expect(studio.snapshot().world.id).toBe('first');
    expect(await studio.files.save()).toBe('Saved');
    expect(await library.openWorld('old')).toBeUndefined();
    expect(await library.save(old, () => {})).toBe('Retry');
    expect(slots.get('old')).toEqual({ world: cycle, savedAt: 3 });
    expect(await library.save({ ...cycle, id: 'new' }, () => {})).toBe('Retry');
    expect(slots.has('new')).toBe(false);
    await studio.dispose();
});
