import type { RallarDataStore } from '@shared-web/browser/rallar-data.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import type { CompanionMovement } from '../play/travelling-companion.ts';
import { decodeStoredBond, isBond, maxCount } from './decode-stored-bond.ts';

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

export interface CompanionAffection {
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

function openCompanions() {
    return rallar.data.open<CompanionBond>('companions', {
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
    export type Store =
        & Pick<RallarDataStore<CompanionBond>, 'hydrate' | 'set' | 'delete' | 'close'>
        & Pick<RallarDataStore<object | null>, 'get'>;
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
