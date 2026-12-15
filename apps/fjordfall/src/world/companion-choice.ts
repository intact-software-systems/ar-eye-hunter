import type { RallarDataStore } from '@shared-web/browser/rallar-data.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';

import type { CompanionMovement } from '../play/travelling-companion.ts';
import { SELF } from '../rules/object-rule.ts';

export interface CompanionBond {
    readonly world: string;
    readonly object: string;
    readonly travelling: boolean;
    readonly movement?: CompanionMovement;
}

const key = 'companion';

function validId(value: unknown) {
    return typeof value === 'string' && value !== SELF && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}

function isBond(value: unknown): value is CompanionBond {
    if (
        !value || typeof value !== 'object' ||
        !('world' in value && validId(value.world)) || !('object' in value && validId(value.object)) ||
        !('travelling' in value && typeof value.travelling === 'boolean')
    ) {
        return false;
    }
    const fields = Object.keys(value).length;
    if (!('movement' in value)) {
        return fields === 3;
    }
    return fields === 4 && (value.movement === 'Ground' || value.movement === 'Fly' || value.movement === 'Swim');
}

function openCompanions() {
    return rallar.data.open<unknown>('companions', {
        dbName: 'fjordfall-companions',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
}

export namespace CompanionChoice {
    export interface Snapshot {
        readonly bond: CompanionBond | undefined;
        readonly busy: boolean;
        readonly temporary: boolean;
        readonly forgetFailed: boolean;
    }
    export type Store = Pick<RallarDataStore<unknown>, 'hydrate' | 'get' | 'set' | 'delete' | 'close'>;
}

export class CompanionChoice {
    private readonly queue = new KeyedSerialRuns<string>();
    private readonly listeners = new Set<() => void>();
    private state: CompanionChoice.Snapshot = { bond: undefined, busy: true, temporary: false, forgetFailed: false };
    private started = false;
    private disposed = false;
    private revision = 0;
    private readonly open: () => Promise<CompanionChoice.Store>;
    constructor(open: () => Promise<CompanionChoice.Store> = openCompanions) {
        this.open = open;
    }
    readonly snapshot = () => this.state;
    readonly subscribe = (listener: () => void) => {
        if (!this.disposed) {
            this.listeners.add(listener);
        }
        return () => {
            this.listeners.delete(listener);
        };
    };
    private publish(state: CompanionChoice.Snapshot) {
        if (this.disposed) {
            return;
        }
        this.state = state;
        for (const listener of this.listeners) {
            listener();
        }
    }
    async start() {
        if (this.started || this.disposed) {
            return;
        }
        this.started = true;
        await this.queue.run(key, async () => {
            try {
                const value = await this.access('read');
                if (!this.revision) {
                    this.publish({
                        bond: isBond(value) ? value : undefined,
                        busy: false,
                        temporary: false,
                        forgetFailed: false
                    });
                }
            }
            catch {
                if (!this.revision) {
                    this.publish({ bond: undefined, busy: false, temporary: true, forgetFailed: false });
                }
            }
        });
    }
    async choose(bond: CompanionBond | undefined) {
        if (this.disposed || (bond !== undefined && !isBond(bond))) {
            return;
        }
        const revision = ++this.revision;
        const saving = this.queue.run(key, async () => {
            let temporary = false;
            try {
                await this.access('write', bond);
            }
            catch {
                temporary = true;
            }
            if (this.revision === revision) {
                this.publish({ bond, busy: false, temporary, forgetFailed: temporary && bond === undefined });
            }
        });
        this.publish({
            bond,
            busy: true,
            temporary: this.state.temporary,
            forgetFailed: bond === undefined && this.state.forgetFailed
        });
        await saving;
    }
    private async access(mode: 'read' | 'write', bond?: CompanionBond) {
        const store = await this.open();
        try {
            // Own the handle before hydration so a failed read can be closed before retry.
            await store.hydrate();
            if (mode === 'read') {
                return await store.get(key);
            }
            if (bond) {
                await store.set(key, bond);
            }
            else {
                await store.delete(key);
            }
        }
        finally {
            await store.close();
        }
    }
    async dispose() {
        this.disposed = true;
        this.listeners.clear();
        await this.queue.whenIdle(key);
    }
}
