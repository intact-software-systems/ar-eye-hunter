import type { RallarDataStore } from '@shared-web/browser/rallar-data.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import type { CompanionMovement } from '../play/travelling-companion.ts';
import {
    cleanIntroductions,
    companionId,
    decodeStoredBond,
    isBond,
    maxCount
} from './decode-stored-bond.ts';
import type { GroundPoint } from './fjord-world.ts';

import type { decorations } from './house-decorations.ts';
import { clearTrickPreference, type TrickPreference } from './trick-preference.ts';

export type TrickMove = 'Hop' | 'Spin' | 'Wiggle';

export interface CompanionTrick {
    readonly name: string;
    readonly moves: readonly TrickMove[];
}

export type HomeDecoration = typeof decorations[number];

export interface CompanionHouse {
    readonly mural?: readonly number[];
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

export type CompanionOuting = (GroundPoint | { readonly post: string; }) & { readonly paused: boolean; };

export interface CompanionGame {
    readonly byToy?: true;
    readonly spot?: GroundPoint;
    readonly world: string;
    readonly peer: string;
    readonly toy: string | null;
    readonly kind: 'Pass' | 'Hide';
}
export interface CompanionBond {
    readonly game?: CompanionGame;
    readonly world: string;
    readonly object: string;
    readonly travelling: boolean;
    readonly movement?: CompanionMovement;
    readonly withoutWings?: true;
    readonly tricks?: readonly CompanionTrick[];
    readonly trickPreference?: TrickPreference;
    readonly discoveries?: readonly ('Trout' | 'Sunstone' | 'Shell')[];
    readonly house?: CompanionHouse;
    readonly garden?: GrowthStage;
    readonly outing?: CompanionOuting;
    readonly personality?: CompanionPersonality;
    readonly growing?: boolean;
    readonly affection?: CompanionAffection;
    readonly met?: readonly string[];
}

export function haveMet(a: CompanionBond, b: CompanionBond): boolean {
    return !!(a.met?.includes(companionId(b)) || b.met?.includes(companionId(a)));
}

export type GrowthStage = 'Sprout' | 'Bud' | 'Bloom';

export function waterGarden(bond: CompanionBond): CompanionBond {
    if (bond.garden === 'Bloom') {
        return bond;
    }
    if (!bond.garden) {
        return { ...bond, garden: 'Sprout' };
    }
    return { ...bond, garden: bond.garden === 'Sprout' ? 'Bud' : 'Bloom' };
}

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

interface StoredCompanions extends CompanionBond {
    readonly friends?: readonly CompanionBond[];
}

function openCompanions() {
    return rallar.data.open<StoredCompanions>('companions', {
        dbName: 'fjordfall-companions',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
}

// A new trick book and its preference are one memory. An unseen favourite belongs to the old book.
function remember(previous: CompanionBond | undefined, next: CompanionBond) {
    const memories = previous && next.tricks ? clearTrickPreference(previous) : previous;
    if (memories?.discoveries && next.discoveries) {
        return { ...memories, ...next, discoveries: [...new Set([...memories.discoveries, ...next.discoveries])] };
    }
    return { ...memories, ...next };
}

function select({ bond, friends }: CompanionChoice.Roster, next: CompanionBond | undefined): CompanionChoice.Roster {
    if (!next) {
        return cleanIntroductions({ bond: friends[0], friends: friends.slice(1) });
    }
    const id = companionId(next);
    if (!bond || companionId(bond) === id) {
        return { bond: next, friends };
    }
    const previous = friends.find((friend) => companionId(friend) === id);
    return {
        bond: remember(previous, next),
        friends: [{ ...bond, travelling: false }, ...friends.filter((friend) => friend !== previous)]
    };
}

// Before the first successful read, the player can only edit memories they can see.
// Keep unseen fields, while honouring any explicit removals made during that time.
function restore(saved: CompanionChoice.Roster, local: CompanionChoice.Roster, forgotten: ReadonlySet<string>) {
    if (!saved.bond || (!local.bond && !forgotten.size)) {
        return saved.bond ? saved : local;
    }
    const unseen = new Map<string, CompanionBond>();
    for (const entry of [saved.bond, ...saved.friends]) {
        const id = companionId(entry);
        if (!forgotten.has(id)) {
            const met = entry.met?.filter((peer) => !forgotten.has(peer));
            unseen.set(id, met ? { ...entry, met } : entry);
        }
    }
    function merge(entry: CompanionBond) {
        const id = companionId(entry);
        const previous = unseen.get(id);
        unseen.delete(id);
        const merged = remember(previous, entry);
        return previous?.met && entry.met ? { ...merged, met: [...previous.met, ...entry.met] } : merged;
    }
    const bond = local.bond && merge(local.bond);
    const friends = local.friends.map(merge);
    for (const entry of unseen.values()) {
        friends.push({ ...entry, travelling: false });
    }
    return cleanIntroductions({ bond: bond ?? friends.shift(), friends });
}

export namespace CompanionChoice {
    export interface Roster {
        readonly bond: CompanionBond | undefined;
        readonly friends: readonly CompanionBond[];
    }
    export interface Snapshot extends Roster {
        readonly busy: boolean;
        readonly temporary: boolean;
        readonly conflict: boolean;
        readonly forgetFailed: boolean;
    }
    export type Store =
        & Pick<RallarDataStore<StoredCompanions>, 'hydrate' | 'set' | 'delete' | 'close'>
        & Pick<RallarDataStore<object | null>, 'get'>;
}

export class CompanionChoice {
    private readonly queue = new KeyedSerialRuns<string>();
    private readonly listeners = new Set<() => void>();
    private state: CompanionChoice.Snapshot = {
        bond: undefined,
        friends: [],
        busy: true,
        temporary: false,
        conflict: false,
        forgetFailed: false
    };
    private forgottenBeforeLoad: Set<string> | undefined = new Set();
    private saved?: CompanionChoice.Roster;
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
        await this.queue.run(key, () => this.sync('read', 0));
    }
    async choose(bond: CompanionBond | undefined) {
        if (this.disposed || (bond !== undefined && !isBond(bond))) {
            return;
        }
        // Ordinary care and stale shortcuts cannot add or erase introductions.
        if (bond) {
            const { met, ...edit } = bond;
            const current = this.state.bond;
            bond = current?.met && companionId(current) === companionId(bond) ? { ...edit, met: current.met } : edit;
        }
        await this.save(bond);
    }
    async introduce(friend: CompanionBond) {
        const { bond, friends } = this.state;
        if (this.disposed || !bond?.travelling || !isBond(friend) || friend.travelling) {
            return;
        }
        const peer = companionId(friend);
        const resting = friends.find((entry) => companionId(entry) === peer);
        if (resting && !haveMet(bond, resting)) {
            await this.save({ ...bond, met: [...bond.met ?? [], peer] });
        }
    }
    private async save(bond: CompanionBond | undefined) {
        // A failed removal already promoted the next friend. Retrying only saves that result.
        const retry = !bond && this.state.forgetFailed;
        const roster = retry ? this.state : select(this.state, bond);
        if (!retry && !bond && this.state.bond) {
            this.forgottenBeforeLoad?.add(companionId(this.state.bond));
        }
        const revision = ++this.revision;
        const saving = this.queue.run(key, () => this.sync(bond ? 'choose' : 'forget', revision));
        this.publish({
            ...roster,
            busy: true,
            temporary: this.state.temporary,
            conflict: this.state.conflict,
            forgetFailed: retry
        });
        await saving;
    }
    private async sync(action: 'read' | 'choose' | 'forget', revision: number) {
        let result: 'saved' | 'conflict' | 'unavailable';
        try {
            // Read through a new handle inside the same cross-tab lock as the comparison and write.
            result = await navigator.locks.request('fjordfall-companions', () => this.access(action !== 'read'));
        }
        catch {
            result = 'unavailable';
        }
        if (this.revision === revision) {
            const temporary = result !== 'saved';
            const conflict = result === 'conflict';
            this.publish({
                ...this.state,
                busy: false,
                temporary,
                conflict,
                forgetFailed: temporary && action === 'forget'
            });
        }
    }
    private async access(write: boolean): Promise<'saved' | 'conflict'> {
        const store = await this.open();
        try {
            // Own the handle before hydration so a failed read can be closed before retry.
            await store.hydrate();
            const saved = decodeStoredBond(await store.get(key));
            if (this.forgottenBeforeLoad) {
                const roster = restore(saved, this.state, this.forgottenBeforeLoad);
                this.forgottenBeforeLoad = undefined;
                this.saved = saved;
                this.state = { ...this.state, ...roster };
            }
            else if (!jsonEquals(saved, this.saved)) {
                return 'conflict';
            }
            if (!write) {
                return 'saved';
            }
            const { bond, friends } = this.state;
            if (bond) {
                await store.set(key, friends.length ? { ...bond, friends } : bond);
            }
            else {
                await store.delete(key);
            }
            this.saved = { bond, friends };
            return 'saved';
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
