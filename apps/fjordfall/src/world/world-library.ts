import type { RallarDataStore } from '@shared-web/browser/rallar-data.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';

import { createWorld, type FjordWorld } from './fjord-world.ts';
import { validateWorld } from './world-file.ts';

export interface WorldSlot {
    readonly world: FjordWorld;
    readonly savedAt: number;
}
export function isSlot(slot: WorldSlot) {
    return Boolean(slot && Number.isFinite(slot.savedAt) && !validateWorld(slot.world).length);
}

export namespace WorldLibrary {
    export interface Dependencies {
        readonly exclusive: <T>(operation: () => Promise<T>) => Promise<T>;
        readonly open: (
            hydrate: 'eager' | 'lazy'
        ) => Promise<Pick<RallarDataStore<WorldSlot>, 'get' | 'set' | 'getAll' | 'close'>>;
        readonly nextId: () => string;
        readonly now: () => number;
    }
    export type Status = 'Saving' | 'Saved' | 'Retry' | 'Conflict';
}
export class WorldLibrary {
    private readonly runs = new KeyedSerialRuns<string>();
    private readonly dependencies: WorldLibrary.Dependencies;
    private readonly savedAt = new Map<string, number>();
    private revision = 0;
    private disposed = false;
    private lastTime = 0;
    constructor(dependencies: WorldLibrary.Dependencies) {
        this.dependencies = dependencies;
    }
    async readSlots() {
        const store = await this.dependencies.open('eager');
        try {
            if (this.disposed) {
                return [];
            }
            const slots = await store.getAll();
            if (!slots.every(isSlot)) {
                throw new Error('Invalid saved data');
            }
            slots.sort((a, b) => b.savedAt - a.savedAt);
            this.lastTime = slots[0]?.savedAt ?? 0;
            for (const slot of slots) {
                this.savedAt.set(slot.world.id, slot.savedAt);
            }
            return slots.map((slot) => slot.world);
        }
        finally {
            await store.close();
        }
    }
    async openWorld(destination: FjordWorld | string) {
        if (typeof destination !== 'string') {
            const status = await this.save(destination, () => {});
            return status === 'Saved' ? destination : undefined;
        }
        try {
            return await this.readWorld(destination);
        }
        catch {
            return undefined;
        }
    }
    private async readWorld(id: string) {
        const store = await this.dependencies.open('lazy');
        try {
            const slot = await store.get(id);
            if (!slot || !isSlot(slot) || slot.world.id !== id) {
                return undefined;
            }
            this.lastTime = Math.max(this.lastTime, slot.savedAt);
            this.savedAt.set(id, slot.savedAt);
            return slot.world;
        }
        finally {
            await store.close();
        }
    }
    create() {
        return createWorld(this.dependencies.nextId());
    }
    save(world: FjordWorld, notify: (status: WorldLibrary.Status) => void) {
        const revision = ++this.revision;
        notify('Saving');
        return this.runs.run('slots', async () => {
            let status: WorldLibrary.Status = 'Saved';
            try {
                status = await this.dependencies.exclusive(() => this.writeWorld(world));
            }
            catch {
                status = 'Retry';
            }
            if (!this.disposed && revision === this.revision) {
                notify(status);
            }
            return status;
        });
    }
    private async writeWorld(world: FjordWorld): Promise<WorldLibrary.Status> {
        // A write-through store reads its cache first. Reopen inside the cross-tab lock so the revision comes from disk.
        const store = await this.dependencies.open('lazy');
        try {
            const previous = await store.get(world.id);
            if (previous && (!isSlot(previous) || previous.world.id !== world.id)) {
                return 'Retry';
            }
            if (previous?.savedAt !== this.savedAt.get(world.id)) {
                return 'Conflict';
            }
            this.lastTime = Math.max(this.lastTime + 1, this.dependencies.now());
            await store.set(world.id, { world, savedAt: this.lastTime });
            this.savedAt.set(world.id, this.lastTime);
            return 'Saved';
        }
        finally {
            await store.close();
        }
    }
    async dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        await this.runs.whenIdle('slots');
    }
}
