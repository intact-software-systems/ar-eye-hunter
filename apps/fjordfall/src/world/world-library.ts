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
        readonly open: () => Promise<Pick<RallarDataStore<WorldSlot>, 'set' | 'getAll' | 'close'>>;
        readonly nextId: () => string;
        readonly now: () => number;
    }
    export type Status = 'Saving' | 'Saved' | 'Retry';
}
export class WorldLibrary {
    private readonly runs = new KeyedSerialRuns<string>();
    private readonly dependencies: WorldLibrary.Dependencies;
    private store: Awaited<ReturnType<WorldLibrary.Dependencies['open']>> | undefined;
    private revision = 0;
    private disposed = false;
    private lastTime = 0;
    constructor(dependencies: WorldLibrary.Dependencies) {
        this.dependencies = dependencies;
    }
    async readSlots() {
        const store = await this.dependencies.open();
        if (this.disposed) {
            await store.close();
            return [];
        }
        this.store = store;
        const slots = await store.getAll();
        if (!slots.every(isSlot)) {
            throw new Error('Invalid saved data');
        }
        slots.sort((a, b) => b.savedAt - a.savedAt);
        this.lastTime = slots[0]?.savedAt ?? 0;
        return slots.map((slot) => slot.world);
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
                this.store ??= await this.dependencies.open();
                this.lastTime = Math.max(this.lastTime + 1, this.dependencies.now());
                await this.store.set(world.id, { world, savedAt: this.lastTime });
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
    async dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        await this.runs.whenIdle('slots');
        await this.store?.close();
    }
}
