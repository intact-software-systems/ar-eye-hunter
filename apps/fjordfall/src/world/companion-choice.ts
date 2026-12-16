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

export type CompanionPersonality = 'Curious' | 'Playful' | 'Brave' | 'Shy';
export type CompanionInteraction = 'Greet' | 'Pet' | 'Play';

interface CompanionAffection {
    readonly Greet: number;
    readonly Pet: number;
    readonly Play: number;
}

export interface CompanionBond {
    readonly world: string;
    readonly object: string;
    readonly travelling: boolean;
    readonly movement?: CompanionMovement;
    readonly tricks?: readonly CompanionTrick[];
    readonly house?: CompanionHouse;
    readonly personality?: CompanionPersonality;
    readonly growing?: boolean;
    readonly affection?: CompanionAffection;
}

export type GrowthStage = 'Sprout' | 'Bud' | 'Bloom';

export function growthStage(bond: CompanionBond): GrowthStage | undefined {
    if (!bond.growing) {
        return;
    }
    const counts = bond.affection;
    if (!counts || !(counts.Greet || counts.Pet || counts.Play)) {
        return 'Sprout';
    }
    return counts.Greet && counts.Pet && counts.Play ? 'Bloom' : 'Bud';
}

const key = 'companion';
const maxCount = 9999;

export function interactWithCompanion(bond: CompanionBond, interaction: CompanionInteraction): CompanionBond {
    const affection = bond.affection ?? { Greet: 0, Pet: 0, Play: 0 };
    const count = Math.min(maxCount, affection[interaction] + 1);
    return { ...bond, affection: { ...affection, [interaction]: count } };
}

export function favouriteInteraction(bond: CompanionBond): CompanionInteraction | undefined {
    let favourite: CompanionInteraction | undefined;
    let highest = 0;
    for (const interaction of ['Greet', 'Pet', 'Play'] as const) {
        const count = bond.affection?.[interaction] ?? 0;
        if (count > highest) {
            highest = count;
            favourite = interaction;
        }
    }
    return favourite;
}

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

function isPersonality(value: unknown): value is CompanionPersonality {
    return value === 'Curious' || value === 'Playful' || value === 'Brave' || value === 'Shy';
}

function isCount(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maxCount;
}

function isAffection(value: unknown): value is CompanionAffection {
    return !!value && typeof value === 'object' && Object.keys(value).length === 3 &&
        'Greet' in value && isCount(value.Greet) &&
        'Pet' in value && isCount(value.Pet) &&
        'Play' in value && isCount(value.Play);
}

const bondFields = [
    'world',
    'object',
    'travelling',
    'movement',
    'tricks',
    'house',
    'personality',
    'affection',
    'growing'
];

function isBond(value: unknown): value is CompanionBond {
    return !!value && typeof value === 'object' && Object.keys(value).every((field) => bondFields.includes(field)) &&
        'world' in value && isId(value.world) && 'object' in value && isId(value.object) &&
        'travelling' in value && typeof value.travelling === 'boolean' &&
        (!('movement' in value) || value.movement === 'Ground' || value.movement === 'Fly' ||
            value.movement === 'Swim') &&
        (!('tricks' in value) || areTricks(value.tricks)) && (!('house' in value) || isHouse(value.house)) &&
        (!('personality' in value) || isPersonality(value.personality)) &&
        (!('growing' in value) || typeof value.growing === 'boolean') &&
        (!('affection' in value) || isAffection(value.affection));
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
    if ('personality' in bond && !isPersonality(bond.personality)) {
        delete bond.personality;
    }
    if ('growing' in bond && typeof bond.growing !== 'boolean') {
        delete bond.growing;
    }
    if ('affection' in bond && !isAffection(bond.affection)) {
        delete bond.affection;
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
