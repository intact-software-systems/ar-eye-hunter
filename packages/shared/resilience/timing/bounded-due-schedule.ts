export namespace BoundedDueSchedule {
    export interface Config {
        /** The most entries the schedule holds at once. */
        readonly capacity: number;
        /** The most entries one owner holds at once. */
        readonly capacityPerOwner: number;
    }

    export interface Entry<T> {
        readonly key: string;
        readonly owner: string;
        readonly dueAtMs: number;
        readonly value: T;
    }

    /** `already-scheduled` keeps the entry the key holds; `full` and `owner-full` keep nothing of the refused entry. */
    export type ScheduleResult = 'scheduled' | 'already-scheduled' | 'full' | 'owner-full';
}

/**
 * Holds at most `capacity` entries, at most `capacityPerOwner` of them one owner's, each under a unique key, and hands
 * out the earliest due one. Entries due at the same time leave in the order they were scheduled. Taking an entry frees
 * its slot and its owner's. Taking scans every held entry, so the capacity bounds its cost.
 */
export class BoundedDueSchedule<T> {
    private readonly config: BoundedDueSchedule.Config;
    /** Insertion order is scheduling order, which breaks ties between entries due at the same time. */
    private readonly entries = new Map<string, BoundedDueSchedule.Entry<T>>();
    private readonly countByOwner = new Map<string, number>();

    constructor(config: BoundedDueSchedule.Config) {
        this.config = config;
    }

    schedule(entry: BoundedDueSchedule.Entry<T>): BoundedDueSchedule.ScheduleResult {
        if (this.entries.has(entry.key)) {
            return 'already-scheduled';
        }
        if (this.entries.size >= this.config.capacity) {
            return 'full';
        }
        const ownerCount = this.countByOwner.get(entry.owner) ?? 0;
        if (ownerCount >= this.config.capacityPerOwner) {
            return 'owner-full';
        }
        this.entries.set(entry.key, entry);
        this.countByOwner.set(entry.owner, ownerCount + 1);
        return 'scheduled';
    }

    /** Removes and returns the earliest entry due at or before `nowMs`, or nothing when none is due. */
    takeDue(nowMs: number): BoundedDueSchedule.Entry<T> | undefined {
        const earliest = this.getEarliest();
        if (earliest === undefined || earliest.dueAtMs > nowMs) {
            return undefined;
        }
        this.deleteEntry(earliest);
        return earliest;
    }

    /** Removes the entry `key` holds, freeing its slot and its owner's; answers whether one was held. */
    remove(key: string): boolean {
        return this.take(key) !== undefined;
    }

    /** Removes and returns the entry `key` holds, or nothing when it holds none. */
    take(key: string): BoundedDueSchedule.Entry<T> | undefined {
        const entry = this.entries.get(key);
        if (entry !== undefined) {
            this.deleteEntry(entry);
        }
        return entry;
    }

    /** Removes and returns every entry `owner` holds, in scheduling order. */
    takeOwned(owner: string): readonly BoundedDueSchedule.Entry<T>[] {
        if (!this.countByOwner.has(owner)) {
            return [];
        }
        const owned = [...this.entries.values()].filter((entry) => entry.owner === owner);
        for (const entry of owned) {
            this.deleteEntry(entry);
        }
        return owned;
    }

    getNextDueAtMs(): number | undefined {
        return this.getEarliest()?.dueAtMs;
    }

    clear(): void {
        this.entries.clear();
        this.countByOwner.clear();
    }

    private deleteEntry(entry: BoundedDueSchedule.Entry<T>): void {
        this.entries.delete(entry.key);
        const ownerCount = this.countByOwner.get(entry.owner) ?? 0;
        if (ownerCount <= 1) {
            this.countByOwner.delete(entry.owner);
        }
        else {
            this.countByOwner.set(entry.owner, ownerCount - 1);
        }
    }

    private getEarliest(): BoundedDueSchedule.Entry<T> | undefined {
        let earliest: BoundedDueSchedule.Entry<T> | undefined;
        for (const entry of this.entries.values()) {
            if (earliest === undefined || entry.dueAtMs < earliest.dueAtMs) {
                earliest = entry;
            }
        }
        return earliest;
    }
}
