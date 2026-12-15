import type { RallarDataStore } from '@shared-web/browser/rallar-data.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';

import type { CompanionMovement } from '../play/travelling-companion.ts';
import { SELF } from '../rules/object-rule.ts';

export type TrickMove = 'Hop' | 'Spin' | 'Wiggle';

export interface CompanionTrick {
    readonly name: string;
    readonly moves: readonly TrickMove[];
}

export interface CompanionBond {
    readonly world: string;
    readonly object: string;
    readonly travelling: boolean;
    readonly movement?: CompanionMovement;
    readonly tricks?: readonly CompanionTrick[];
}

const key = 'companion';

function isId(value: unknown): value is string {
    return typeof value === 'string' && value !== SELF && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}

function isTrick(value: unknown): value is CompanionTrick {
    if (
        !value || typeof value !== 'object' || Object.keys(value).length !== 2 ||
        !('name' in value && typeof value.name === 'string') || !('moves' in value && Array.isArray(value.moves))
    ) {
        return false;
    }
    const { name, moves } = value;
    return name.length > 0 && name.length <= 20 && name === name.trim() &&
        moves.length > 0 && moves.length <= 5 &&
        [...moves].every((move) => move === 'Hop' || move === 'Spin' || move === 'Wiggle');
}

function areTricks(value: unknown): value is readonly CompanionTrick[] {
    if (!Array.isArray(value) || value.length > 3) {
        return false;
    }
    const tricks = [...value];
    return tricks.every(isTrick) && new Set(tricks.map((trick) => trick.name.toLowerCase())).size === tricks.length;
}

function isBond(value: unknown): value is CompanionBond {
    if (
        !value || typeof value !== 'object' ||
        !('world' in value && isId(value.world)) || !('object' in value && isId(value.object)) ||
        !('travelling' in value && typeof value.travelling === 'boolean')
    ) {
        return false;
    }
    if ('tricks' in value && !areTricks(value.tricks)) {
        return false;
    }
    if ('movement' in value && value.movement !== 'Ground' && value.movement !== 'Fly' && value.movement !== 'Swim') {
        return false;
    }
    return Object.keys(value).every((field) => ['world', 'object', 'travelling', 'movement', 'tricks'].includes(field));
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
                const value = await store.get(key);
                // A damaged lesson must not cost a companion its home.
                if (value && typeof value === 'object' && 'tricks' in value && !areTricks(value.tricks)) {
                    const { tricks, ...bond } = value;
                    return bond;
                }
                return value;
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
