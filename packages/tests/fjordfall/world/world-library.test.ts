import { expect, it } from 'vitest';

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
    const status = (value: string) => events.push(value);
    const world = library.create();
    const saving = library.save(world, status);
    const rejected = library.save({ ...world, name: 'Full' }, status);
    first.resolve();
    await Promise.all([saving, rejected]);
    expect(events).toEqual(['Saving', 'Saving', 'Retry']);
    expect(stored.get('draft')?.world).toEqual(world);
    await library.save({ ...world, name: 'New' }, status);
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
    expect(await starting).toEqual([]);
    const second = openLibrary();
    await second.readSlots();
    await second.dispose();
    await second.dispose();
    expect(closes).toBe(2);
});
