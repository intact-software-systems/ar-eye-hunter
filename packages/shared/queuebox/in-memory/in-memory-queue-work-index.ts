import type { Temporal } from '@js-temporal/polyfill';

import {
    getImmutableOrderedTreeItem,
    getImmutableOrderedTreeItemsAfter,
    insertImmutableOrderedTreeItem,
    removeImmutableOrderedTreeItem,
    type ImmutableOrderedTreeLocate,
    type ImmutableOrderedTreeNode
} from '../../ordered-tree/immutable-ordered-tree.ts';
import type { ResourceInboxWorkPage } from '../queue-box-types.ts';
import { toResourceEntryDueEpochNanoseconds } from '../resource-inbox/resource-inbox-claim-order.ts';
import type { EntityStatus, ResourceEntry } from '../ResourceEntry.ts';

export namespace InMemoryQueueWorkIndex {
    export interface Page {
        readonly keys: readonly string[];
        readonly nextCursor: ResourceInboxWorkPage.Cursor | null;
    }

    /** A key's place in the due order of its type and status. */
    export interface Placement {
        readonly key: string;
        /** The key's turn in the entry map's insertion order: kept while the index holds the key, new after a removal. */
        readonly arrival: number;
        /** The row's due instant in epoch nanoseconds (`toResourceEntryDueEpochNanoseconds`). */
        readonly dueAtEpochNs: bigint;
        /** Whether the row carries a next time. */
        readonly dated: boolean;
    }

    /** A place in due order: a key's due instant and its arrival, whether or not the index still holds the key. */
    export type DuePosition = Pick<Placement, 'dueAtEpochNs' | 'arrival'>;

    export interface DueRead {
        readonly typeIds: Iterable<string>;
        readonly statusIds: Iterable<EntityStatus>;
        /** A row whose next time is later is not read; null reads every row. A row with no next time is always read. */
        readonly nextTimeAtOrBefore: Temporal.Instant | null;
        /** Only the rows after this place in due order are read; null reads from the earliest row. */
        readonly after: DuePosition | null;
    }
}

type PlacementTree = ImmutableOrderedTreeNode<InMemoryQueueWorkIndex.Placement> | null;

/**
 * One type and status's keys three times over: in key order, and in due order with the rows that carry a next time
 * apart from those that do not. A claim takes an undated row whatever its creation instant, so a read bounded by a
 * next time stops in the dated tree alone.
 */
interface QueueWorkScope {
    readonly byKey: PlacementTree;
    readonly dated: PlacementTree;
    readonly undated: PlacementTree;
}

interface DueStreamHead {
    readonly stream: Iterator<InMemoryQueueWorkIndex.Placement>;
    placement: InMemoryQueueWorkIndex.Placement;
}

const EMPTY_SCOPE: QueueWorkScope = { byKey: null, dated: null, undated: null };

/**
 * An index of queue-owned keys; message values remain in InMemoryQueueBox. Every tree is immutable, so a copy holds
 * the roots and no write copies the keys it does not move.
 */
export class InMemoryQueueWorkIndex {
    private readonly scopes = new Map<string, QueueWorkScope>();
    private nextArrival = 0;

    clone(): InMemoryQueueWorkIndex {
        const copy = new InMemoryQueueWorkIndex();
        for (const [scopeId, scope] of this.scopes) {
            copy.scopes.set(scopeId, scope);
        }
        copy.nextArrival = this.nextArrival;
        return copy;
    }

    /** Reads in key order; the caller validates the request. */
    read(request: ResourceInboxWorkPage.Request): InMemoryQueueWorkIndex.Page {
        const scope = this.scopes.get(toInMemoryQueueWorkScopeId(request.typeId, request.status)) ?? EMPTY_SCOPE;
        const after = request.cursor?.position;
        const keys: string[] = [];
        for (const placement of getImmutableOrderedTreeItemsAfter(scope.byKey, locateKeyAfter(after))) {
            keys.push(placement.key);
            if (keys.length === request.maxToRead) {
                break;
            }
        }
        return {
            keys,
            nextCursor: keys.length === request.maxToRead
                ? { typeId: request.typeId, status: request.status, position: keys[keys.length - 1] }
                : null
        };
    }

    /**
     * The keys of these types and statuses in due order, ties in arrival order, read one at a time from the index
     * as it is now: a later write does not change what the read answers.
     */
    readDue(read: InMemoryQueueWorkIndex.DueRead): Iterable<InMemoryQueueWorkIndex.Placement> {
        const lastEpochNs = read.nextTimeAtOrBefore?.epochNanoseconds;
        const statusIds = [...read.statusIds];
        const scopes = [...read.typeIds].flatMap((typeId) =>
            statusIds.flatMap((status) => this.scopes.get(toInMemoryQueueWorkScopeId(typeId, status)) ?? [])
        );
        const locate = read.after === null ? locateFirst : locateDueAfter(read.after);
        return mergeDueOrderedPlacements(scopes.flatMap((scope) => [
            readDatedPlacements(getImmutableOrderedTreeItemsAfter(scope.dated, locate), lastEpochNs),
            getImmutableOrderedTreeItemsAfter(scope.undated, locate)
        ]));
    }

    /**
     * `previous` names the type and status the key is held under; the key's arrival and due place are the index's
     * own, so a row whose next time moves is re-placed and a key the index does not hold arrives now.
     */
    replace(key: string, previous: ResourceEntry | undefined, entry: ResourceEntry): void {
        const held = this.getPlacement(key, previous);
        const placement = toPlacement(key, entry, held?.arrival ?? this.nextArrival);
        if (held === undefined) {
            this.nextArrival += 1;
        }
        else if (
            previous?.typeId === entry.typeId && previous.status === entry.status &&
            held.dated === placement.dated && compareDuePlacements(held, placement) === 0
        ) {
            return;
        }
        this.remove(key, previous);
        const scopeId = toInMemoryQueueWorkScopeId(entry.typeId, entry.status);
        this.scopes.set(scopeId, toScopeWith(this.scopes.get(scopeId) ?? EMPTY_SCOPE, placement));
    }

    remove(key: string, entry: ResourceEntry | undefined): void {
        const held = this.getPlacement(key, entry);
        if (entry === undefined || held === undefined) {
            return;
        }
        const scopeId = toInMemoryQueueWorkScopeId(entry.typeId, entry.status);
        const scope = toScopeWithout(this.scopes.get(scopeId) ?? EMPTY_SCOPE, held);
        if (scope.byKey === null) {
            this.scopes.delete(scopeId);
        }
        else {
            this.scopes.set(scopeId, scope);
        }
    }

    private getPlacement(
        key: string,
        entry: ResourceEntry | undefined
    ): InMemoryQueueWorkIndex.Placement | undefined {
        const scope = entry === undefined
            ? undefined
            : this.scopes.get(toInMemoryQueueWorkScopeId(entry.typeId, entry.status));
        return getImmutableOrderedTreeItem(scope?.byKey ?? null, locateKey(key));
    }
}

/** The id of one type and status's rows: the scope an order and a bound of expired rows are kept for. */
export function toInMemoryQueueWorkScopeId(typeId: string, status: EntityStatus): string {
    return JSON.stringify([typeId, status]);
}

function toPlacement(key: string, entry: ResourceEntry, arrival: number): InMemoryQueueWorkIndex.Placement {
    return {
        key,
        arrival,
        dueAtEpochNs: toResourceEntryDueEpochNanoseconds(entry),
        dated: entry.dequeueAudit.nextTs !== undefined
    };
}

function toScopeWith(scope: QueueWorkScope, placement: InMemoryQueueWorkIndex.Placement): QueueWorkScope {
    const dueOrder = placement.dated ? 'dated' : 'undated';
    return {
        ...scope,
        byKey: insertImmutableOrderedTreeItem(scope.byKey, placement, locateKey(placement.key)),
        [dueOrder]: insertImmutableOrderedTreeItem(scope[dueOrder], placement, locateDue(placement))
    };
}

function toScopeWithout(scope: QueueWorkScope, placement: InMemoryQueueWorkIndex.Placement): QueueWorkScope {
    const dueOrder = placement.dated ? 'dated' : 'undated';
    return {
        ...scope,
        byKey: removeImmutableOrderedTreeItem(scope.byKey, locateKey(placement.key)),
        [dueOrder]: removeImmutableOrderedTreeItem(scope[dueOrder], locateDue(placement))
    };
}

function locateKey(key: string): ImmutableOrderedTreeLocate<InMemoryQueueWorkIndex.Placement> {
    return (held) => key < held.key ? -1 : key > held.key ? 1 : 0;
}

/** The position after `after`, so the read starts at the next key; absent, the position before every key. */
function locateKeyAfter(after: string | undefined): ImmutableOrderedTreeLocate<InMemoryQueueWorkIndex.Placement> {
    return after === undefined ? locateFirst : (held) => after < held.key ? -1 : 1;
}

function locateFirst(): number {
    return -1;
}

function locateDue(
    placement: InMemoryQueueWorkIndex.Placement
): ImmutableOrderedTreeLocate<InMemoryQueueWorkIndex.Placement> {
    return (held) => compareDuePlacements(placement, held);
}

/** The position after `after` in due order, so the read starts at the next row, held or not. */
function locateDueAfter(
    after: InMemoryQueueWorkIndex.DuePosition
): ImmutableOrderedTreeLocate<InMemoryQueueWorkIndex.Placement> {
    return (held) => compareDuePlacements(after, held) < 0 ? -1 : 1;
}

function compareDuePlacements(
    left: InMemoryQueueWorkIndex.DuePosition,
    right: InMemoryQueueWorkIndex.DuePosition
): number {
    if (left.dueAtEpochNs === right.dueAtEpochNs) {
        return left.arrival - right.arrival;
    }
    return left.dueAtEpochNs < right.dueAtEpochNs ? -1 : 1;
}

function* readDatedPlacements(
    dated: Iterable<InMemoryQueueWorkIndex.Placement>,
    lastEpochNs: bigint | undefined
): Generator<InMemoryQueueWorkIndex.Placement> {
    for (const placement of dated) {
        if (lastEpochNs !== undefined && placement.dueAtEpochNs > lastEpochNs) {
            return;
        }
        yield placement;
    }
}

/** Every stream is in due order; the earliest head is read next, and only the stream it came from reads on. */
function* mergeDueOrderedPlacements(
    streams: readonly Iterator<InMemoryQueueWorkIndex.Placement>[]
): Generator<InMemoryQueueWorkIndex.Placement> {
    const heads = streams.flatMap(toDueStreamHead);
    while (heads.length > 0) {
        const earliest = heads.reduce((left, right) =>
            compareDuePlacements(right.placement, left.placement) < 0 ? right : left
        );
        yield earliest.placement;
        const next = earliest.stream.next();
        if (next.done === true) {
            heads.splice(heads.indexOf(earliest), 1);
        }
        else {
            earliest.placement = next.value;
        }
    }
}

function toDueStreamHead(stream: Iterator<InMemoryQueueWorkIndex.Placement>): DueStreamHead[] {
    const next = stream.next();
    return next.done === true ? [] : [{ stream, placement: next.value }];
}
