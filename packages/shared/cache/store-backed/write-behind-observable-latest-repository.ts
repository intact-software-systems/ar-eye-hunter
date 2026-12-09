import { NEVER_EXPIRE_AT_TIMESTAMP, type PersistenceProvider } from '../../persistence/PersistenceProvider.ts';
import { toError } from '../../resilience/to-error.ts';
import {
    ObservableLatestRepository,
    type ObservableLatestRepositoryOptions
} from '../observable/observable-latest-repository.ts';
import type { ObservableLatestValue } from '../observable/observable-latest-value.ts';
import {
    ObservableValueEventType,
    type ObservableKeyedValueEvent,
    type ObservableKeyedValueListener,
    type ObservableKeyedValues,
    type PushKeyedValues,
    type ReadableKeyedValues,
    type Unsubscribe,
    type UpdateIfNewerOptions
} from '../RepositoryInterfaces.ts';

export type PersistenceErrorListener<K, V> = (
    error: Error,
    event: ObservableKeyedValueEvent<K, V>
) => void | Promise<void>;

export type WriteBehindObservableLatestRepositoryOptions<K, V> =
    & Omit<ObservableLatestRepositoryOptions<K, V>, 'maxEntries'>
    & Readonly<{
        persistence: PersistenceProvider<K, V>;
        onPersistenceError?: PersistenceErrorListener<K, V>;
        /**
         * Maps a written value to its absolute on-disk expiry timestamp.
         * Default: now + ttlMs when ttlMs is set, otherwise NEVER_EXPIRE_AT_TIMESTAMP.
         */
        expireAtFor?: (value: V) => number;
    }>;

/**
 * Write-behind cache: writes update RAM synchronously and the persistence layer
 * is updated in the background via the observable event surface.
 *
 * - Reads are served from RAM; the persistence layer never participates in the read path.
 * - Created/Updated events propagate to setItem; Deleted events propagate to removeItem.
 * - Refreshed events are ignored: the equality predicate already determined no real change.
 * - The persistence mirror is attached at construction, so writes made before hydration persist
 *   too. Hydration loads only keys RAM does not already hold, so it never replaces a newer write,
 *   and the values it loads are not written back.
 * - Deletes and conditional writes decide from RAM alone; hydrate first when that decision must
 *   include keys that exist only in the persistence layer.
 *
 * Strong points: low write latency, observers fire immediately, simple API
 * (still implements PushKeyedValues<K, V>). Weak point: a tab-close mid-flush
 * can lose the most-recent in-flight writes. Use WriteThroughObservableLatestRepository
 * when durability matters more than write latency.
 */
export class WriteBehindObservableLatestRepository<K, V> implements PushKeyedValues<K, V>, ObservableKeyedValues<K, V> {
    private readonly memory: ObservableLatestRepository<K, V>;
    private readonly persistence: PersistenceProvider<K, V>;
    private readonly onPersistenceError?: PersistenceErrorListener<K, V>;
    private readonly expireAtFor: (value: V) => number;
    private readonly valuesLoadedFromPersistence = new Map<K, V>();
    private readonly mirrorSubscription: Unsubscribe;

    private hydrationPromise: Promise<void> | undefined;
    private hydrated = false;
    private writeChain: Promise<void> = Promise.resolve();

    public constructor(
        options: WriteBehindObservableLatestRepositoryOptions<K, V>
    ) {
        this.memory = new ObservableLatestRepository<K, V>({ ...options, maxEntries: undefined });
        this.persistence = options.persistence;
        this.onPersistenceError = options.onPersistenceError;

        const ttlMs = options.ttlMs;
        this.expireAtFor = options.expireAtFor ?? ((_value) =>
            ttlMs !== undefined && Number.isFinite(ttlMs)
                ? Date.now() + ttlMs
                : NEVER_EXPIRE_AT_TIMESTAMP);

        this.mirrorSubscription = this.memory.onChangeDo((event) => {
            this.mirror(event);
        });
    }

    public hydrate(): Promise<void> {
        if (!this.hydrationPromise) {
            this.hydrationPromise = this.runHydrate();
        }
        return this.hydrationPromise;
    }

    public whenHydrated(): Promise<void> {
        return this.hydrationPromise ?? Promise.resolve();
    }

    public isHydrated(): boolean {
        return this.hydrated;
    }

    private async runHydrate(): Promise<void> {
        const keys = await this.persistence.getAllKeys();
        for (const key of keys) {
            const value = await this.persistence.getItem(key);
            if (value !== undefined && !this.memory.hasValue(key)) {
                this.valuesLoadedFromPersistence.set(key, value);
                this.memory.accept(key, value);
            }
        }

        await this.memory.whenIdle();
        this.hydrated = true;
    }

    private mirror(event: ObservableKeyedValueEvent<K, V>): void {
        if (event.type === ObservableValueEventType.Refreshed) {
            return;
        }
        if (this.isLoadedFromPersistence(event)) {
            this.valuesLoadedFromPersistence.delete(event.key);
            return;
        }

        const apply = () =>
            this.applyMirror(event).catch((error) => this.reportPersistenceError(toError(error), event));
        this.writeChain = this.writeChain.then(apply, apply);
    }

    private isLoadedFromPersistence(event: ObservableKeyedValueEvent<K, V>): boolean {
        return event.type === ObservableValueEventType.Created &&
            Object.is(this.valuesLoadedFromPersistence.get(event.key), event.value);
    }

    private async applyMirror(
        event: ObservableKeyedValueEvent<K, V>
    ): Promise<void> {
        if (event.type === ObservableValueEventType.Deleted) {
            await this.persistence.removeItem(event.key);
            return;
        }

        const value = event.value;
        if (value === undefined) {
            return;
        }

        await this.persistence.setItem(event.key, value, {
            expireAtTimestamp: this.expireAtFor(value)
        });
    }

    private async reportPersistenceError(
        error: Error,
        event: ObservableKeyedValueEvent<K, V>
    ): Promise<void> {
        if (this.onPersistenceError) {
            try {
                await this.onPersistenceError(error, event);
            }
            catch (callbackError) {
                console.error(
                    'Error handling persistent repository failure',
                    callbackError
                );
            }
            return;
        }

        console.error('Error persisting observable repository write', error);
    }

    // ── PushKeyedValues delegation ───────────────────────────────────────────

    public accept(key: K, value: V): void {
        this.memory.accept(key, value);
    }

    public async acceptAndNotify(key: K, value: V): Promise<void> {
        this.accept(key, value);
        await this.whenIdle();
    }

    public next(key: K, value: V): void {
        this.memory.next(key, value);
    }

    public set(key: K, value: V): this {
        this.memory.set(key, value);
        return this;
    }

    public asCallback(key: K): (value: V) => void {
        return this.memory.asCallback(key);
    }

    public latest(key: K): ObservableLatestValue<V> {
        return this.memory.latest(key);
    }

    public read(key: K): V | undefined {
        return this.memory.read(key);
    }

    public peek(key: K): V | undefined {
        return this.memory.peek(key);
    }

    public get(key: K): V {
        return this.memory.get(key);
    }

    public getOrElse(key: K, fallback: V): V {
        return this.memory.getOrElse(key, fallback);
    }

    public getOrElseGet(key: K, factory: () => V): V {
        return this.memory.getOrElseGet(key, factory);
    }

    public hasValue(key: K): boolean {
        return this.memory.hasValue(key);
    }

    public expired(key: K): boolean {
        return this.memory.expired(key);
    }

    public refreshing(key: K): boolean {
        return this.memory.refreshing(key);
    }

    public take(key: K): V | undefined {
        return this.memory.take(key);
    }

    public takeIfExpired(key: K): V | undefined {
        return this.memory.takeIfExpired(key);
    }

    public compareAndSet(key: K, expect: V | undefined, update: V): boolean {
        return this.memory.compareAndSet(key, expect, update);
    }

    public getAndSet(key: K, update: V): V | undefined {
        return this.memory.getAndSet(key, update);
    }

    public touch(key: K): boolean {
        return this.memory.touch(key);
    }

    public updateIfPresent(key: K, updater: (current: V) => V): boolean {
        return this.memory.updateIfPresent(key, updater);
    }

    public updateOrCreate(
        key: K,
        updater: (current: V | undefined) => V
    ): boolean {
        return this.memory.updateOrCreate(key, updater);
    }

    public setIfAbsent(key: K, creator: () => V): V {
        return this.memory.setIfAbsent(key, creator);
    }

    public updateIfNewer(
        key: K,
        next: V,
        options: UpdateIfNewerOptions<V>
    ): boolean {
        return this.memory.updateIfNewer(key, next, options);
    }

    // ── ReadableKeyedValues delegation ───────────────────────────────────────

    public has(key: K): boolean {
        return this.memory.has(key);
    }

    public delete(key: K): boolean {
        return this.memory.delete(key);
    }

    public clear(key: K): void {
        this.memory.clear(key);
    }

    public clearAll(): void {
        this.memory.clearAll();
    }

    public deleteExpired(): number {
        return this.memory.deleteExpired();
    }

    public size(): number {
        return this.memory.size();
    }

    public keys(): IterableIterator<K> {
        return this.memory.keys();
    }

    public values(): IterableIterator<ObservableLatestValue<V>> {
        return this.memory.values();
    }

    public entriesView(): IterableIterator<[K, ObservableLatestValue<V>]> {
        return this.memory.entriesView();
    }

    public readAllValues(): V[] {
        return this.memory.readAllValues();
    }

    public readable(): ReadableKeyedValues<K, V> {
        return this;
    }

    // ── ObservableKeyedValues delegation ─────────────────────────────────────

    public onCreatedDo(
        listener: ObservableKeyedValueListener<K, V>
    ): Unsubscribe {
        return this.memory.onCreatedDo(listener);
    }

    public onUpdatedDo(
        listener: ObservableKeyedValueListener<K, V>
    ): Unsubscribe {
        return this.memory.onUpdatedDo(listener);
    }

    public onRefreshedDo(
        listener: ObservableKeyedValueListener<K, V>
    ): Unsubscribe {
        return this.memory.onRefreshedDo(listener);
    }

    public onDeletedDo(
        listener: ObservableKeyedValueListener<K, V>
    ): Unsubscribe {
        return this.memory.onDeletedDo(listener);
    }

    public onChangeDo(
        listener: ObservableKeyedValueListener<K, V>
    ): Unsubscribe {
        return this.memory.onChangeDo(listener);
    }

    // ── lifecycle ────────────────────────────────────────────────────────────

    public async whenIdle(): Promise<void> {
        // Loop until both the in-memory observer queue and the persistence
        // write chain settle in the same pass. Mirroring an event enqueues
        // a write, and a write may happen while the in-memory queue drains.
        while (true) {
            const memoryIdle = this.memory.whenIdle();
            const writes = this.writeChain;
            await Promise.all([memoryIdle, writes]);
            if (writes === this.writeChain) {
                return;
            }
        }
    }

    public async flush(): Promise<void> {
        await this.whenIdle();
    }

    public async dispose(): Promise<void> {
        this.memory.dispose();
        await this.whenIdle();
        this.mirrorSubscription.unsubscribe();
    }
}
