import type { ClientCoMemberView } from '@shared/api/client-co-member-view.ts';
import type { ClientPrincipalRef } from '@shared/api/client-types.ts';
import {
    configureObservableLatestRepository,
    newObservableLatestRepositoryToken,
    readAllObservableLatestRepository,
    requireObservableLatestRepository
} from '@shared/cache/configure-latest-repository.ts';
import {
    ObservableLatestRepository,
    type ObservableLatestRepositoryOptions
} from '@shared/cache/observable/observable-latest-repository.ts';
import type { ObservableValueEventType } from '@shared/cache/RepositoryInterfaces.ts';
import type { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { toClientStateSnapshotRepositoryKey } from './client-state-snapshot-repository-key.ts';
import { decideStateSnapshotRevision } from './state-snapshot-revision.ts';

/** Another principal's latest co-member view; the caller's own snapshot lives in the client snapshot repository. */
export type ClientCoMemberViewRepositoryOptions =
    & Omit<ObservableLatestRepositoryOptions<string, ClientCoMemberView>, 'ttlMs' | 'equals'>
    & { ttlMs: number; };

export interface ClientCoMemberViewChange {
    readonly kind: ObservableValueEventType;
    readonly view: ClientCoMemberView | undefined;
    readonly manager: RepositoryManager | undefined;
}

export const clientCoMemberViewRepositoryToken = newObservableLatestRepositoryToken<string, ClientCoMemberView>(
    'shared.repository.client-co-member-views',
    'Client co-member view repository is not configured'
);

export function configureClientCoMemberViewRepository(
    options: ClientCoMemberViewRepositoryOptions,
    manager?: RepositoryManager
): ObservableLatestRepository<string, ClientCoMemberView> {
    return configureObservableLatestRepository(
        clientCoMemberViewRepositoryToken,
        { ...options, equals: (left, right) => left.stateRevision === right.stateRevision },
        manager
    );
}

export function onClientCoMemberViewChange(
    listener: (change: ClientCoMemberViewChange) => void | Promise<void>,
    manager?: RepositoryManager
): () => void {
    const subscription = requireClientCoMemberViewRepository(manager).onChangeDo(async (event) => {
        await listener({ kind: event.type, view: event.value, manager });
    });
    return () => {
        subscription.unsubscribe();
    };
}

export async function waitForClientCoMemberViewChangesIdle(manager?: RepositoryManager): Promise<void> {
    await requireClientCoMemberViewRepository(manager).whenIdle();
}

export function getAllClientCoMemberViews(manager?: RepositoryManager): ClientCoMemberView[] {
    return readAllObservableLatestRepository(clientCoMemberViewRepositoryToken, manager);
}

export function findClientCoMemberViewByPrincipalId(
    principalId: string,
    manager?: RepositoryManager
): ClientCoMemberView | undefined {
    return getAllClientCoMemberViews(manager)
        .filter((view) => view.principalId === principalId)
        .toSorted((left, right) => right.stateRevision - left.stateRevision)
        .at(0);
}

/** Latest revision wins per principal; returns whether any view was inserted or advanced. */
export function setClientCoMemberViews(
    views: readonly ClientCoMemberView[],
    manager?: RepositoryManager
): boolean {
    const repository = requireClientCoMemberViewRepository(manager);
    let isAnyUpdated = false;
    for (const view of views) {
        const key = toClientStateSnapshotRepositoryKey(view);
        const decision = decideStateSnapshotRevision({
            entity: 'Client',
            current: repository.read(key),
            incoming: view,
            stateRevisionOf: (value) => value.stateRevision,
            equals: jsonEquals
        });
        if (decision === 'inserted' || decision === 'advanced') {
            repository.set(key, view);
            isAnyUpdated = true;
        }
    }
    return isAnyUpdated;
}

export function removeClientCoMemberViewIfUnchanged(
    ref: ClientPrincipalRef,
    expected: ClientCoMemberView,
    manager?: RepositoryManager
): boolean {
    return requireClientCoMemberViewRepository(manager).compareAndDelete(
        toClientStateSnapshotRepositoryKey(ref),
        expected
    );
}

function requireClientCoMemberViewRepository(
    manager?: RepositoryManager
): ObservableLatestRepository<string, ClientCoMemberView> {
    return requireObservableLatestRepository(clientCoMemberViewRepositoryToken, manager);
}
