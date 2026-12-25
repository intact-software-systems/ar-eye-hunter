import { afterEach, onTestFinished, vi } from 'vitest';

import type { BrowserConnectedMiddleware } from '@shared-web/browser/connection/initialise-browser-middleware.ts';
import type { BrowserServerClockSession } from '@shared-web/browser/connection/server-clock/browser-server-clock-session.ts';
import type * as RoomGroupStateMutationWorkflowsModule from '@shared-web/browser/rooms/room-group-state-mutation-workflows.ts';
import type * as RoomGroupStateWorkflowsModule from '@shared-web/browser/rooms/room-group-state-workflows.ts';
import type * as RoomMembershipGroupStateWorkflowsModule from '@shared-web/browser/rooms/room-membership-group-state-workflows.ts';
import type * as StateCacheLifecycleModule from '@shared-web/browser/state-cache/browser-state-cache-lifecycle.ts';
import type { StateCacheChangeListener } from '@shared-web/browser/state-cache/browser-state-cache-lifecycle.ts';
import type { AuthSession, OverlayInfo } from '@shared/api/api-config.ts';
import { isSameGroupRef, toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import {
    configureGroupStateSnapshotRepository,
    findGroupStateSnapshotByRef,
    getAllGroupStateSnapshots,
    removeGroupStateSnapshotByRef,
    replaceGroupStateSnapshotIfUnchanged,
    setGroupStateSnapshot,
    setGroupStateSnapshots
} from '@shared/repository/group-state-snapshots-repository.ts';

import { createGroupSnapshotFixture } from '../authoritative-group-fixtures.ts';
import { createDefaultBrowserServerClockFixture } from '../connection/browser-server-clock-fixture.ts';
import { endPageTabSession } from '../session/end-page-tab-session.ts';

interface RoomSnapshotScopeFixture {
    readonly applicationId?: string;
    readonly workspaceId?: string;
}

const rtcCaptureReceipt = await vi.hoisted(async () => (await import('../rtc/browser-rtc-capture-fixture.ts')).createBrowserRtcCaptureReceiptFixture());

const roomWorkflowMocks = await vi.hoisted(async () => {
    const { createDefaultApiMiddlewareTestDouble } = await import('../api-middleware-test-double.ts');
    const { createAvailablePublicationCryptoFixture } = await import('../../shared/signature/publication-crypto-fixtures.ts');
    const context = createDefaultApiMiddlewareTestDouble();
    const publicationCrypto = await createAvailablePublicationCryptoFixture();
    const operationLog: string[] = [];

    return {
        operationLog,
        /** The clock of each connect, oldest first; closing the last ends the page's connection. */
        serverClocks: new Array<BrowserServerClockSession.Port>(),
        cacheListeners: new Set<StateCacheChangeListener>(),
        session: context.session,
        context,
        publicationCrypto,
        createAndJoinStateGroup: vi.fn<(typeof RoomGroupStateWorkflowsModule)['createAndJoinStateGroup']>(),
        joinStateGroup: vi.fn<(typeof RoomGroupStateWorkflowsModule)['joinStateGroup']>(),
        leaveStateGroup: vi.fn<(typeof RoomGroupStateWorkflowsModule)['leaveStateGroup']>(),
        updateStateGroupDetails: vi.fn<(typeof RoomGroupStateMutationWorkflowsModule)['updateStateGroupDetails']>(),
        updateStateGroupMetadata: vi.fn<(typeof RoomGroupStateMutationWorkflowsModule)['updateStateGroupMetadata']>(),
        archiveStateGroup: vi.fn<(typeof RoomGroupStateMutationWorkflowsModule)['archiveStateGroup']>(),
        deleteStateGroup: vi.fn<(typeof RoomGroupStateMutationWorkflowsModule)['deleteStateGroup']>(),
        createStateGroupInvite: vi.fn<(typeof RoomMembershipGroupStateWorkflowsModule)['createStateGroupInvite']>(),
        acceptStateGroupInvite: vi.fn<(typeof RoomMembershipGroupStateWorkflowsModule)['acceptStateGroupInvite']>(),
        removeStateGroupMember: vi.fn<(typeof RoomMembershipGroupStateWorkflowsModule)['removeStateGroupMember']>(),
        banStateGroupMember: vi.fn<(typeof RoomMembershipGroupStateWorkflowsModule)['banStateGroupMember']>(),
        unbanStateGroupMember: vi.fn<(typeof RoomMembershipGroupStateWorkflowsModule)['unbanStateGroupMember']>(),
        setStateGroupMemberRole: vi.fn<(typeof RoomMembershipGroupStateWorkflowsModule)['setStateGroupMemberRole']>(),
        transferStateGroupOwnership: vi.fn<(typeof RoomMembershipGroupStateWorkflowsModule)['transferStateGroupOwnership']>(),
        hydrateStateCache: vi.fn<(typeof StateCacheLifecycleModule)['browserStateCacheLifecycle']['hydrate']>(),
        onCacheChange: vi.fn<(typeof StateCacheLifecycleModule)['browserStateCacheLifecycle']['onChange']>(),
        readSession: vi.fn<() => AuthSession | undefined>(() => context.session)
    };
});

// The real store under fake-indexeddb cannot stand in: its operations, and its wait for other pages, run on timers,
// so a test on fake timers (join-room's recovery-read bounds) never receives the key. This page reaches no other.
vi.mock(import('@shared-web/browser/composition/create-default-publication-key-store.ts'), async () => {
    const { createPagePublicationKeyStore, InMemoryDurablePublicationKeyStore } = await import(
        '../../shared/signature/publication-key-store-fixtures.ts'
    );
    const durable = new InMemoryDurablePublicationKeyStore();
    durable.pairs.set(roomWorkflowMocks.session.sessionId, roomWorkflowMocks.publicationCrypto.keyPair);
    const store = createPagePublicationKeyStore({ durable });
    return { createDefaultPublicationKeyStore: () => store };
});

const { createInitialiseMiddlewareDouble } = await vi.hoisted(async () => await import('../connection/create-initialise-middleware-double.ts'));
vi.mock(import('@shared-web/browser/connection/initialise-browser-middleware.ts'), () => ({
    initialiseMiddleware: createInitialiseMiddlewareDouble(async (): Promise<BrowserConnectedMiddleware> => {
        const serverClock = createDefaultBrowserServerClockFixture();
        roomWorkflowMocks.serverClocks.push(serverClock);
        return { middleware: roomWorkflowMocks.context.middleware, rtcCaptureReceipt, serverClock, checkpoints: [] };
    })
}));

vi.mock(import('@shared-web/browser/rooms/room-group-state-workflows.ts'), async (importOriginal) => ({
    ...await importOriginal(),
    createAndJoinStateGroup: roomWorkflowMocks.createAndJoinStateGroup,
    joinStateGroup: roomWorkflowMocks.joinStateGroup,
    leaveStateGroup: roomWorkflowMocks.leaveStateGroup
}));

vi.mock(import('@shared-web/browser/rooms/room-group-state-mutation-workflows.ts'), () => ({
    updateStateGroupDetails: roomWorkflowMocks.updateStateGroupDetails,
    updateStateGroupMetadata: roomWorkflowMocks.updateStateGroupMetadata,
    archiveStateGroup: roomWorkflowMocks.archiveStateGroup,
    deleteStateGroup: roomWorkflowMocks.deleteStateGroup
}));

vi.mock(import('@shared-web/browser/rooms/room-membership-group-state-workflows.ts'), async (importOriginal) => ({
    ...await importOriginal(),
    createStateGroupInvite: roomWorkflowMocks.createStateGroupInvite,
    acceptStateGroupInvite: roomWorkflowMocks.acceptStateGroupInvite,
    removeStateGroupMember: roomWorkflowMocks.removeStateGroupMember,
    banStateGroupMember: roomWorkflowMocks.banStateGroupMember,
    unbanStateGroupMember: roomWorkflowMocks.unbanStateGroupMember,
    setStateGroupMemberRole: roomWorkflowMocks.setStateGroupMemberRole,
    transferStateGroupOwnership: roomWorkflowMocks.transferStateGroupOwnership
}));

vi.mock(import('@shared-web/browser/state-cache/browser-state-cache-lifecycle.ts'), () => ({
    browserStateCacheLifecycle: {
        hydrate: roomWorkflowMocks.hydrateStateCache,
        onChange: roomWorkflowMocks.onCacheChange,
        initialise: vi.fn(),
        cancelSnapshotAssemblies: vi.fn(() => undefined)
    }
}));

vi.mock(import('@shared/api/auth.ts'), () => ({
    clearSession: vi.fn(() => {
        roomWorkflowMocks.readSession.mockReturnValue(undefined);
    }),
    isLoggedIn: vi.fn(() => roomWorkflowMocks.readSession() !== undefined),
    readSession: roomWorkflowMocks.readSession,
    writeSession: vi.fn((session: AuthSession) => {
        roomWorkflowMocks.readSession.mockReturnValue(session);
    })
}));

vi.mock(import('@shared/repository/client-state-snapshots-repository.ts'), () => ({
    findClientStateSnapshotByPrincipalId: vi.fn(),
    getAllClientStateSnapshots: vi.fn(() => [])
}));

vi.mock(import('@shared-web/browser/state-cache/client-co-member-views-repository.ts'), () => ({
    getAllClientCoMemberViews: vi.fn(() => [])
}));

vi.mock(import('@shared/repository/overlays-repository.ts'), async (importOriginal) => {
    const actual = await importOriginal();
    const { isRepositoryNotFoundError } = await import('@shared/cache/RepositoryManager.ts');
    // The rooms tests configure the overlay repositories only when a test observes
    // them; a drain before that is the ordinary "nothing to drain".
    const drainIfConfigured = async (drain: () => Promise<void>): Promise<void> => {
        try {
            await drain();
        }
        catch (error) {
            if (!(error instanceof Error && isRepositoryNotFoundError(error))) {
                throw error;
            }
        }
    };
    return {
        ...actual,
        findPlannedOverlayById: vi.fn((overlayId, manager) => actual.findPlannedOverlayById(overlayId, manager)),
        findAcceptedOverlayById: vi.fn((overlayId, manager) => actual.findAcceptedOverlayById(overlayId, manager)),
        removePlannedOverlayByIdIfUnchanged: vi.fn(() => false),
        removeAcceptedOverlayByIdIfUnchanged: vi.fn(() => false),
        waitForPlannedOverlayChangesIdle: vi.fn(async (manager) => await drainIfConfigured(() => actual.waitForPlannedOverlayChangesIdle(manager))),
        waitForAcceptedOverlayChangesIdle: vi.fn(async (manager) => await drainIfConfigured(() => actual.waitForAcceptedOverlayChangesIdle(manager)))
    };
});

export function getRoomWorkflowMocks(): typeof roomWorkflowMocks {
    return roomWorkflowMocks;
}

// The tests change the stored session between them, as new pages would; each starts as a fresh tab (D1135).
afterEach(endPageTabSession);

export function resetRoomWorkflowTestRuntime(): void {
    vi.clearAllMocks();
    vi.useRealTimers();
    roomWorkflowMocks.operationLog.length = 0;
    roomWorkflowMocks.serverClocks.length = 0;
    configureGroupStateSnapshotRepository({ ttlMs: 60_000 });
    roomWorkflowMocks.cacheListeners.clear();
    roomWorkflowMocks.readSession.mockReturnValue(roomWorkflowMocks.session);
    resetRoomWorkflowEntryMocks();
    resetRoomWorkflowMutationMocks();
    resetRoomWorkflowCacheMocks();
}

export function createRoomSnapshot(
    groupId: string,
    sessionIds: readonly string[],
    scope: RoomSnapshotScopeFixture = {}
): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({
        applicationId: scope.applicationId ?? 'app-1',
        workspaceId: scope.workspaceId ?? 'workspace-1',
        groupId,
        sessionIds
    });
    const { clientId, sessionId } = roomWorkflowMocks.session;
    const principal = (id: string) => id === sessionId ? clientId : id;
    return {
        ...snapshot,
        group: { ...snapshot.group, ownerPrincipalId: principal(snapshot.group.ownerPrincipalId) },
        members: snapshot.members.map((row) => ({ ...row, principalId: principal(row.principalId) })),
        activeSessions: snapshot.activeSessions.map((row) => ({
            ...row,
            principalId: principal(row.principalId),
            expiresAtEpochMs: Date.now() + 60_000
        }))
    };
}

/** The same room as the server lists it once it is archived: its members stay, and nobody is present. */
export function toArchivedRoomSnapshot(snapshot: GroupSnapshot): GroupSnapshot {
    const { status: _active, archived: _archived, deleted: _deleted, ...group } = snapshot.group;
    const groupRevision = snapshot.causalRevision.groupRevision + 1;
    return {
        ...snapshot,
        onlineMemberCount: 0,
        activeSessions: [],
        causalRevision: { ...snapshot.causalRevision, groupRevision },
        group: { ...group, snapshotVersion: groupRevision, status: 'archived', archived: group.created, deleted: null }
    };
}

/** Seeding replaces what the cache holds; what it has ever held only grows, as in the repository. */
export function seedRoomSnapshots(snapshots: readonly GroupSnapshot[]): void {
    for (const current of getAllGroupStateSnapshots()) {
        if (!snapshots.some((snapshot) => isSameGroupRef(snapshot.group, current.group))) {
            removeGroupStateSnapshotByRef(current.group);
        }
    }
    for (const snapshot of snapshots) {
        const current = findGroupStateSnapshotByRef(snapshot.group);
        if (current) {
            replaceGroupStateSnapshotIfUnchanged(current, snapshot);
        }
        else {
            setGroupStateSnapshot(snapshot);
        }
    }
}

export function mockRoomCreateSuccess(snapshot: GroupSnapshot): void {
    roomWorkflowMocks.createAndJoinStateGroup.mockImplementation(async (input) => {
        roomWorkflowMocks.operationLog.push(`create:${input.displayName}`);
        return snapshot;
    });
}

export function rejectCreateWith(error: Error): void {
    roomWorkflowMocks.createAndJoinStateGroup.mockImplementation(async (input) => {
        roomWorkflowMocks.operationLog.push(`create:${input.displayName}`);
        throw error;
    });
}

export function mockRoomJoinSuccess(snapshot: GroupSnapshot): void {
    roomWorkflowMocks.joinStateGroup.mockImplementation(async (input) => {
        roomWorkflowMocks.operationLog.push(`join:${input.groupId}`);
        return {
            ...snapshot,
            activeSessions: snapshot.activeSessions.map((presence) =>
                presence.sessionId === input.sessionId
                    ? { ...presence, generationId: input.generationId, expiresAtEpochMs: Date.now() + 120_000 }
                    : presence
            )
        };
    });
}

export function rejectJoinWith(error: Error): void {
    roomWorkflowMocks.joinStateGroup.mockImplementation(async (input) => {
        roomWorkflowMocks.operationLog.push(`join:${input.groupId}`);
        throw error;
    });
}

export function mockRoomLeaveSuccess(snapshot: GroupSnapshot): void {
    roomWorkflowMocks.leaveStateGroup.mockImplementation(async (input) => {
        roomWorkflowMocks.operationLog.push(`leave:${input.groupId}`);
        return snapshot;
    });
}

export function rejectLeaveWith(error: Error): void {
    roomWorkflowMocks.leaveStateGroup.mockImplementation(async (input) => {
        roomWorkflowMocks.operationLog.push(`leave:${input.groupId}`);
        throw error;
    });
}

export async function publishRoomSnapshots(snapshots: readonly GroupSnapshot[]): Promise<void> {
    seedRoomSnapshots(snapshots);
    await notifyCacheListeners(snapshots);
}

function resetRoomWorkflowEntryMocks(): void {
    roomWorkflowMocks.createAndJoinStateGroup.mockImplementation(async (input) => {
        roomWorkflowMocks.operationLog.push(`create:${input.displayName}`);
        throw new Error('create not mocked');
    });
    roomWorkflowMocks.joinStateGroup.mockImplementation(async (input) => {
        roomWorkflowMocks.operationLog.push(`join:${input.groupId}`);
        throw new Error('join not mocked');
    });
    roomWorkflowMocks.leaveStateGroup.mockImplementation(async (input) => {
        roomWorkflowMocks.operationLog.push(`leave:${input.groupId}`);
        throw new Error('leave not mocked');
    });
}

function resetRoomWorkflowMutationMocks(): void {
    roomWorkflowMocks.updateStateGroupDetails.mockImplementation(async () => {
        throw new Error('update not mocked');
    });
    roomWorkflowMocks.updateStateGroupMetadata.mockImplementation(async () => {
        throw new Error('metadata update not mocked');
    });
    roomWorkflowMocks.archiveStateGroup.mockImplementation(async () => {
        throw new Error('archive not mocked');
    });
    roomWorkflowMocks.deleteStateGroup.mockImplementation(async () => {
        throw new Error('delete not mocked');
    });
    roomWorkflowMocks.createStateGroupInvite.mockImplementation(async () => {
        throw new Error('invite not mocked');
    });
    roomWorkflowMocks.acceptStateGroupInvite.mockImplementation(async () => {
        throw new Error('accept invite not mocked');
    });
    roomWorkflowMocks.removeStateGroupMember.mockImplementation(async () => {
        throw new Error('remove member not mocked');
    });
    roomWorkflowMocks.banStateGroupMember.mockImplementation(async () => {
        throw new Error('ban member not mocked');
    });
    roomWorkflowMocks.unbanStateGroupMember.mockImplementation(async () => {
        throw new Error('unban member not mocked');
    });
    roomWorkflowMocks.setStateGroupMemberRole.mockImplementation(async () => {
        throw new Error('set role not mocked');
    });
    roomWorkflowMocks.transferStateGroupOwnership.mockImplementation(async () => {
        throw new Error('transfer ownership not mocked');
    });
}

function resetRoomWorkflowCacheMocks(): void {
    roomWorkflowMocks.hydrateStateCache.mockImplementation(
        async (input) => {
            roomWorkflowMocks.operationLog.push(
                `hydrate:${input.groupSnapshots.map((snapshot) => snapshot.group.groupId).join(',')}`
            );
            setGroupStateSnapshots(input.groupSnapshots);
            await notifyCacheListeners(input.groupSnapshots);
        }
    );
    roomWorkflowMocks.onCacheChange.mockImplementation((listener) => {
        roomWorkflowMocks.cacheListeners.add(listener);
        return () => {
            roomWorkflowMocks.cacheListeners.delete(listener);
        };
    });
}

export async function notifyCacheListeners(groups: readonly GroupSnapshot[]): Promise<void> {
    await Promise.all(
        [...roomWorkflowMocks.cacheListeners].map(async (listener) =>
            await listener({
                clients: [],
                groups
            })
        )
    );
}

/** The session holds the room's accepted layout as the relay between two neighbours, until the test ends. */
export async function holdRelayLayout(roomRef: GroupRef): Promise<void> {
    // The rooms runtime mocks the overlay repository, so the spy is read once that mock is registered.
    const { findAcceptedOverlayById } = await import('@shared/repository/overlays-repository.ts');
    const readAccepted = vi.mocked(findAcceptedOverlayById);
    const passThrough = readAccepted.getMockImplementation();
    const relayLayout: OverlayInfo = {
        overlayId: toScopedOverlayId(roomRef),
        groupRef: roomRef,
        provenance: 'server',
        state: 'active',
        topology: 'tree',
        name: 'room',
        sourceGroupStateCausalRevision: { groupRevision: 1, presenceRevision: 3 },
        nextHopSessionIds: ['peer-a', 'peer-c'],
        degreeLimit: 3,
        overlayVersion: 1,
        createdByClientId: 'server',
        createdAtEpochMs: 1,
        updatedAtEpochMs: 1,
        nextHopsBySessionId: { 'session-1': ['peer-a', 'peer-c'], 'peer-a': ['session-1'], 'peer-c': ['session-1'] }
    };
    readAccepted.mockImplementation((overlayId, manager) => overlayId === relayLayout.overlayId ? relayLayout : passThrough?.(overlayId, manager));
    onTestFinished(() => {
        readAccepted.mockImplementation(passThrough ?? (() => undefined));
    });
}

/** A request of a room's leave: the relay's drain, the presence disconnect, or the membership leave. */
export function toRoomLeaveStep(url: string): 'drain' | 'disconnect' | 'leave' {
    return url.includes('/drain/') ? 'drain' : url.includes('/disconnect/') ? 'disconnect' : 'leave';
}
