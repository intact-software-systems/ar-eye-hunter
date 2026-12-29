import { readGroupVersion } from '@shared/api/group-client-views.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import {
    configureObservableLatestRepository,
    newObservableLatestRepositoryToken,
    readAllObservableLatestRepository,
    readObservableLatestRepositoryValue,
    requireObservableLatestRepository
} from '@shared/cache/configure-latest-repository.ts';
import {
    ObservableLatestRepository,
    type ObservableLatestRepositoryOptions
} from '@shared/cache/observable/observable-latest-repository.ts';
import {
    ObservableValueEventType,
    type ObservableKeyedValueEvent,
    type ReadableKeyedValues
} from '@shared/cache/RepositoryInterfaces.ts';
import type { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { toGroupStateSnapshotRepositoryKey } from './group-state-snapshot-repository-key.ts';
import {
    decideGroupSnapshotCausalRevision,
    GroupStateSnapshotIncomparableError
} from './group-state-snapshot-revision.ts';
import {
    toStateSnapshotObservation,
    type StateSnapshotObservation,
    type StateSnapshotRevisionDecision
} from './state-snapshot-revision.ts';

export {
    fromGroupStateSnapshotRepositoryKey,
    type GroupStateSnapshotRepositoryRef,
    toGroupStateSnapshotRepositoryKey
} from './group-state-snapshot-repository-key.ts';
export { GroupStateSnapshotIncomparableError } from './group-state-snapshot-revision.ts';

export type GroupStateSnapshotRepositoryOptions =
    & Omit<ObservableLatestRepositoryOptions<string, GroupSnapshot>, 'ttlMs' | 'equals'>
    & { ttlMs: number; };

export interface GroupStateSnapshotChange {
    readonly kind: ObservableValueEventType;
    readonly groupRef: GroupRef;
    readonly snapshot?: GroupSnapshot;
    readonly previous?: GroupSnapshot;
    readonly version: number;
    readonly previousVersion?: number;
    readonly manager?: RepositoryManager;
}

export type GroupStateSnapshotChangeListener = (
    change: GroupStateSnapshotChange
) => void | Promise<void>;

export const groupStateSnapshotRepositoryToken = newObservableLatestRepositoryToken<string, GroupSnapshot>(
    'shared.repository.group-state-snapshots',
    'Group state snapshot repository is not configured'
);

const groupSessionIndexes = new WeakMap<ObservableLatestRepository<string, GroupSnapshot>, Map<string, Set<string>>>();
const observedGroupSnapshotKeys = new WeakMap<ObservableLatestRepository<string, GroupSnapshot>, Set<string>>();

interface GroupSnapshotIndexReplacement {
    readonly repository: ObservableLatestRepository<string, GroupSnapshot>;
    readonly key: string;
    readonly previous: GroupSnapshot | undefined;
    readonly next: GroupSnapshot;
}

export function configureGroupStateSnapshotRepository(
    options: GroupStateSnapshotRepositoryOptions,
    manager?: RepositoryManager
): ObservableLatestRepository<string, GroupSnapshot> {
    const repository = configureObservableLatestRepository(
        groupStateSnapshotRepositoryToken,
        {
            ...options,
            equals: (left, right) =>
                left.causalRevision.groupRevision === right.causalRevision.groupRevision &&
                left.causalRevision.presenceRevision === right.causalRevision.presenceRevision &&
                jsonEquals(left, right)
        },
        manager
    );
    groupSessionIndexes.set(repository, new Map());
    observedGroupSnapshotKeys.set(repository, new Set());
    return repository;
}

export function onGroupStateSnapshotChange(
    listener: GroupStateSnapshotChangeListener,
    manager?: RepositoryManager
): () => void {
    const subscription = requireGroupStateSnapshotRepository(manager)
        .onChangeDo(async (event) => {
            await listener(toGroupStateSnapshotChange(event, manager));
        });
    return () => {
        subscription.unsubscribe();
    };
}

export async function waitForGroupStateSnapshotChangesIdle(
    manager?: RepositoryManager
): Promise<void> {
    await requireGroupStateSnapshotRepository(manager).whenIdle();
}

function requireGroupStateSnapshotRepository(
    manager?: RepositoryManager
): ObservableLatestRepository<string, GroupSnapshot> {
    return requireObservableLatestRepository(groupStateSnapshotRepositoryToken, manager);
}

export function readableGroupStateSnapshotCache(
    manager?: RepositoryManager
): ReadableKeyedValues<string, GroupSnapshot> {
    return requireGroupStateSnapshotRepository(manager).readable();
}

export function findGroupStateSnapshotByRef(
    ref: GroupRef,
    manager?: RepositoryManager
): GroupSnapshot | undefined {
    return readObservableLatestRepositoryValue(
        groupStateSnapshotRepositoryToken,
        toGroupStateSnapshotRepositoryKey(ref),
        manager
    );
}

/** The snapshot the cache last held of the group, expired or not; undefined once it was removed. */
export function findLastGroupStateSnapshotByRef(
    ref: GroupRef,
    manager?: RepositoryManager
): GroupSnapshot | undefined {
    return requireGroupStateSnapshotRepository(manager).peek(toGroupStateSnapshotRepositoryKey(ref));
}

/** When the cached snapshot of the group lapses from the cache; undefined when none is held. */
export function findGroupStateSnapshotExpiresAtByRef(
    ref: GroupRef,
    manager?: RepositoryManager
): number | undefined {
    return requireGroupStateSnapshotRepository(manager).readExpiresAtEpochMs(toGroupStateSnapshotRepositoryKey(ref));
}

export function wasGroupStateSnapshotObservedByRef(
    ref: GroupRef,
    manager?: RepositoryManager
): boolean {
    const repository = requireGroupStateSnapshotRepository(manager);
    return observedGroupSnapshotKeysForRepository(repository).has(
        toGroupStateSnapshotRepositoryKey(ref)
    );
}

export function findFirstGroupStateSnapshotRefSessionIdIsIn(
    sessionId: string,
    manager?: RepositoryManager
): GroupRef | undefined {
    return readAllObservableLatestRepository(groupStateSnapshotRepositoryToken, manager)
        .find((snapshot) => snapshot.activeSessions.some((activeSession) => activeSession.sessionId === sessionId))
        ?.group;
}

export function findGroupStateSnapshotsBySessionIds(
    sessionIds: readonly string[],
    manager?: RepositoryManager
): GroupSnapshot[] {
    const uniqueSessionIds = [...new Set(sessionIds)];
    if (uniqueSessionIds.length === 0) {
        return [];
    }

    const repository = requireGroupStateSnapshotRepository(manager);
    const index = groupSessionIndexForRepository(repository);
    const sessionGroupKeys: Set<string>[] = [];
    for (const sessionId of uniqueSessionIds) {
        const keys = index.get(sessionId);
        if (!keys || keys.size === 0) {
            return [];
        }
        sessionGroupKeys.push(keys);
    }
    const [smallest, ...rest] = sessionGroupKeys.toSorted((left, right) => left.size - right.size);
    const snapshots: GroupSnapshot[] = [];

    for (const groupKey of smallest) {
        if (!rest.every((keys) => keys.has(groupKey))) {
            continue;
        }

        const snapshot = repository.read(groupKey);
        if (!snapshot) {
            removeGroupKeyFromSessionIndex(index, groupKey);
            continue;
        }

        if (groupSnapshotHasSessionIds(snapshot, uniqueSessionIds)) {
            snapshots.push(snapshot);
        }
    }

    return snapshots;
}

export function setGroupStateSnapshots(
    snapshots: readonly GroupSnapshot[],
    manager?: RepositoryManager
): boolean {
    let isAnyUpdated = false;
    for (const snapshot of snapshots) {
        if (setGroupStateSnapshot(snapshot, manager)) {
            isAnyUpdated = true;
        }
    }
    return isAnyUpdated;
}

export function setGroupStateSnapshot(
    snapshot: GroupSnapshot,
    manager?: RepositoryManager
): boolean {
    const decision = writeGroupStateSnapshot(snapshot, manager);
    if (decision === 'incomparable') {
        throw new GroupStateSnapshotIncomparableError(snapshot.group);
    }
    return decision === 'inserted' || decision === 'advanced';
}

export function observeGroupStateSnapshot(
    snapshot: GroupSnapshot,
    manager?: RepositoryManager
): StateSnapshotObservation {
    return toStateSnapshotObservation(
        writeGroupStateSnapshot(snapshot, manager)
    );
}

function writeGroupStateSnapshot(
    snapshot: GroupSnapshot,
    manager?: RepositoryManager
): StateSnapshotRevisionDecision {
    const repository = requireGroupStateSnapshotRepository(manager);
    const repositoryKey = toGroupStateSnapshotRepositoryKey(snapshot.group);
    const current = repository.read(repositoryKey);
    const previousForIndex = repository.peek(repositoryKey);
    const decision = decideGroupSnapshotCausalRevision(current, snapshot);

    if (decision === 'inserted' || decision === 'advanced') {
        repository.set(repositoryKey, snapshot);
        observedGroupSnapshotKeysForRepository(repository).add(repositoryKey);
        replaceGroupSnapshotInSessionIndex({
            repository,
            key: repositoryKey,
            previous: previousForIndex,
            next: snapshot
        });
        return decision;
    }

    return decision;
}

export function removeGroupStateSnapshotByRef(
    ref: GroupRef,
    manager?: RepositoryManager
): boolean {
    const repository = requireGroupStateSnapshotRepository(manager);
    const repositoryKey = toGroupStateSnapshotRepositoryKey(ref);
    const previous = repository.peek(repositoryKey);
    const removed = repository.delete(repositoryKey);
    if (removed) {
        removeGroupSnapshotFromSessionIndex(
            groupSessionIndexForRepository(repository),
            repositoryKey,
            previous
        );
    }
    return removed;
}

export function removeGroupStateSnapshotIfUnchanged(
    ref: GroupRef,
    expected: GroupSnapshot,
    manager?: RepositoryManager
): boolean {
    const repository = requireGroupStateSnapshotRepository(manager);
    const repositoryKey = toGroupStateSnapshotRepositoryKey(ref);
    const removed = repository.compareAndDelete(repositoryKey, expected);
    if (removed) {
        removeGroupSnapshotFromSessionIndex(
            groupSessionIndexForRepository(repository),
            repositoryKey,
            expected
        );
    }
    return removed;
}

/** A current authoritative acquisition may renew cache age without changing domain facts. */
export function refreshGroupStateSnapshotIfUnchanged(
    expected: GroupSnapshot,
    authoritative: GroupSnapshot,
    manager?: RepositoryManager
): boolean {
    const key = toGroupStateSnapshotRepositoryKey(expected.group);
    if (key !== toGroupStateSnapshotRepositoryKey(authoritative.group) || !jsonEquals(expected, authoritative)) {
        return false;
    }
    const repository = requireGroupStateSnapshotRepository(manager);
    if (repository.read(key) !== expected) {
        return false;
    }
    return repository.touch(key);
}

export function replaceGroupStateSnapshotIfUnchanged(
    expected: GroupSnapshot,
    replacement: GroupSnapshot,
    manager?: RepositoryManager
): boolean {
    const expectedKey = toGroupStateSnapshotRepositoryKey(expected.group);
    const replacementKey = toGroupStateSnapshotRepositoryKey(replacement.group);
    if (expectedKey !== replacementKey) {
        throw new TypeError('Group snapshot replacement must retain the group reference.');
    }
    const repository = requireGroupStateSnapshotRepository(manager);
    const replaced = repository.compareAndSet(expectedKey, expected, replacement);
    if (!replaced) {
        return false;
    }
    observedGroupSnapshotKeysForRepository(repository).add(expectedKey);
    replaceGroupSnapshotInSessionIndex({
        repository,
        key: expectedKey,
        previous: expected,
        next: replacement
    });
    return true;
}

export function getAllGroupStateSnapshots(
    manager?: RepositoryManager
): GroupSnapshot[] {
    return readAllObservableLatestRepository(groupStateSnapshotRepositoryToken, manager);
}

/** The snapshot the cache last held of every group, expired or not; a removed one is gone. */
export function getAllLastGroupStateSnapshots(
    manager?: RepositoryManager
): GroupSnapshot[] {
    return [...requireGroupStateSnapshotRepository(manager).values()].flatMap((entry) => entry.peek() ?? []);
}

function groupSessionIndexForRepository(
    repository: ObservableLatestRepository<string, GroupSnapshot>
): Map<string, Set<string>> {
    let index = groupSessionIndexes.get(repository);
    if (!index) {
        index = readGroupSessionIndex(repository);
        groupSessionIndexes.set(repository, index);
    }
    return index;
}

function observedGroupSnapshotKeysForRepository(
    repository: ObservableLatestRepository<string, GroupSnapshot>
): Set<string> {
    let observedKeys = observedGroupSnapshotKeys.get(repository);
    if (!observedKeys) {
        observedKeys = new Set(repository.keys());
        observedGroupSnapshotKeys.set(repository, observedKeys);
    }
    return observedKeys;
}

function readGroupSessionIndex(
    repository: ObservableLatestRepository<string, GroupSnapshot>
): Map<string, Set<string>> {
    const index: Map<string, Set<string>> = new Map();
    for (const [key, entry] of repository.entriesView()) {
        const snapshot = entry.read();
        if (snapshot) {
            addGroupSnapshotToSessionIndex(index, key, snapshot);
        }
    }
    return index;
}

function replaceGroupSnapshotInSessionIndex(input: GroupSnapshotIndexReplacement): void {
    const { repository, key, previous, next } = input;
    const index = groupSessionIndexForRepository(repository);
    removeGroupSnapshotFromSessionIndex(index, key, previous);
    addGroupSnapshotToSessionIndex(index, key, next);
}

function addGroupSnapshotToSessionIndex(
    index: Map<string, Set<string>>,
    key: string,
    snapshot: GroupSnapshot
): void {
    for (const session of snapshot.activeSessions) {
        let groupKeys = index.get(session.sessionId);
        if (!groupKeys) {
            groupKeys = new Set();
            index.set(session.sessionId, groupKeys);
        }
        groupKeys.add(key);
    }
}

function removeGroupSnapshotFromSessionIndex(
    index: Map<string, Set<string>>,
    key: string,
    snapshot: GroupSnapshot | undefined
): void {
    if (!snapshot) {
        removeGroupKeyFromSessionIndex(index, key);
        return;
    }

    for (const session of snapshot.activeSessions) {
        const groupKeys = index.get(session.sessionId);
        if (!groupKeys) {
            continue;
        }

        groupKeys.delete(key);
        if (groupKeys.size === 0) {
            index.delete(session.sessionId);
        }
    }
}

function removeGroupKeyFromSessionIndex(
    index: Map<string, Set<string>>,
    key: string
): void {
    for (const [sessionId, groupKeys] of index) {
        groupKeys.delete(key);
        if (groupKeys.size === 0) {
            index.delete(sessionId);
        }
    }
}

function groupSnapshotHasSessionIds(
    snapshot: GroupSnapshot,
    sessionIds: readonly string[]
): boolean {
    const activeSessionIds = new Set(
        snapshot.activeSessions.map((session) => session.sessionId)
    );
    return sessionIds.every((sessionId) => activeSessionIds.has(sessionId));
}

function toGroupStateSnapshotChange(
    event: ObservableKeyedValueEvent<string, GroupSnapshot>,
    manager?: RepositoryManager
): GroupStateSnapshotChange {
    const snapshot = event.value ?? event.previous;
    if (!snapshot) {
        throw new Error(
            `Cannot build group snapshot change without a snapshot for key ${event.key}`
        );
    }

    return {
        kind: event.type,
        groupRef: snapshot.group,
        snapshot: event.value,
        previous: event.previous,
        version: readGroupVersion(snapshot),
        previousVersion: event.previous
            ? readGroupVersion(event.previous)
            : undefined,
        manager
    };
}
