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

export type HomeDecoration = 'Empty' | 'Flowers' | 'Lantern' | 'Tree' | 'Cushion';

export interface CompanionHouse {
    readonly roof: 'Gable' | 'Round' | 'Flat';
    readonly paint: 'Berry' | 'Lagoon' | 'Honey';
    readonly left: HomeDecoration;
    readonly right: HomeDecoration;
}

export interface CompanionBond {
    readonly world: string;
    readonly object: string;
    readonly travelling: boolean;
    readonly movement?: CompanionMovement;
    readonly tricks?: readonly CompanionTrick[];
    readonly house?: CompanionHouse;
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

function isDecoration(value: unknown): value is HomeDecoration {
    return typeof value === 'string' && ['Empty', 'Flowers', 'Lantern', 'Tree', 'Cushion'].includes(value);
}

function isHouse(value: unknown): value is CompanionHouse {
    return !!value && typeof value === 'object' && Object.keys(value).length === 4 &&
        'roof' in value && (value.roof === 'Gable' || value.roof === 'Round' || value.roof === 'Flat') &&
        'paint' in value && (value.paint === 'Berry' || value.paint === 'Lagoon' || value.paint === 'Honey') &&
        'left' in value && isDecoration(value.left) && 'right' in value && isDecoration(value.right);
}

const bondFields = ['world', 'object', 'travelling', 'movement', 'tricks', 'house'];

function isBond(value: unknown): value is CompanionBond {
    return !!value && typeof value === 'object' && Object.keys(value).every((field) => bondFields.includes(field)) &&
        'world' in value && isId(value.world) && 'object' in value && isId(value.object) &&
        'travelling' in value && typeof value.travelling === 'boolean' &&
        (!('movement' in value) || value.movement === 'Ground' || value.movement === 'Fly' ||
            value.movement === 'Swim') &&
        (!('tricks' in value) || areTricks(value.tricks)) && (!('house' in value) || isHouse(value.house));
}

function decodeStoredBond(value: unknown): CompanionBond | undefined {
    if (!value || typeof value !== 'object') {
        return;
    }
    // Recover independent memories on read only. Reject malformed edits in full.
    const bond = { ...value };
    if ('tricks' in bond && !areTricks(bond.tricks)) {
        delete bond.tricks;
    }
    if ('house' in bond && !isHouse(bond.house)) {
        delete bond.house;
    }
    return isBond(bond) ? bond : undefined;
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
                        bond: decodeStoredBond(value),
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
