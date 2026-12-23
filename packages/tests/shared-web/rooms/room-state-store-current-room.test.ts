import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BrowserFacadeRuntimeState } from '@shared-web/browser/composition/browser-facade-runtime-state.ts';
import { BrowserTransportRuntime } from '@shared-web/browser/connection/browser-transport-runtime.ts';
import { RoomStateStore } from '@shared-web/browser/rooms/room-state-store.ts';
import { createRallarStateCacheReadPort } from '@shared-web/browser/state-cache/rallar-state-store.ts';
import { readSession } from '@shared/api/auth.ts';
import type { ClientSnapshot } from '@shared/api/client-types.ts';
import type { GroupMember, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import {
    createActiveGroupMemberFixture,
    createActiveGroupPresenceSessionFixture,
    createClientSnapshotFixture,
    createGroupSnapshotFixture
} from '../authoritative-group-fixtures.ts';
import { QUIET_PAGE_RELOAD } from '../page-reload/page-reload-fixtures.ts';

const stateMocks = vi.hoisted(() => ({
    session: {
        clientId: 'principal-1',
        sessionId: 'session-1',
        username: 'principal-1',
        accessToken: 'token-1',
        expiresAtEpochMs: Date.now() + 60_000
    },
    groups: [] as GroupSnapshot[],
    clients: [] as ClientSnapshot[],
    repositoriesConfigured: false
}));

vi.mock('@shared/api/auth.ts', () => ({
    clearSession: vi.fn(),
    isLoggedIn: vi.fn(() => true),
    readSession: vi.fn(() => stateMocks.session),
    writeSession: vi.fn()
}));

vi.mock('@shared/repository/client-state-snapshots-repository.ts', () => ({
    findClientStateSnapshotByPrincipalId: (principalId: string) => {
        requireConfiguredRepositories();
        return stateMocks.clients.find((snapshot) => snapshot.principal.principalId === principalId);
    },
    getAllClientStateSnapshots: () => {
        requireConfiguredRepositories();
        return [...stateMocks.clients];
    }
}));

vi.mock('@shared-web/browser/state-cache/client-co-member-views-repository.ts', () => ({
    getAllClientCoMemberViews: () => {
        requireConfiguredRepositories();
        return [];
    }
}));

vi.mock('@shared/repository/group-state-snapshots-repository.ts', () => ({
    findFirstGroupStateSnapshotRefSessionIdIsIn: (sessionId: string) => {
        requireConfiguredRepositories();
        return stateMocks.groups.find((snapshot) => snapshot.activeSessions.some((session) => session.sessionId === sessionId))?.group;
    },
    findGroupStateSnapshotByRef: (roomRef: GroupRef) => {
        requireConfiguredRepositories();
        return stateMocks.groups.find(
            (snapshot) =>
                snapshot.group.applicationId === roomRef.applicationId &&
                snapshot.group.workspaceId === roomRef.workspaceId &&
                snapshot.group.groupId === roomRef.groupId
        );
    },
    getAllGroupStateSnapshots: () => {
        requireConfiguredRepositories();
        return [...stateMocks.groups];
    }
}));

describe('room state store current-room projection', () => {
    beforeEach(() => {
        stateMocks.groups.length = 0;
        stateMocks.clients.length = 0;
        stateMocks.repositoriesConfigured = false;
    });

    it('recovers only explicit selection owned by this session, including after same-room reselection', () => {
        const runtime = new BrowserFacadeRuntimeState(
            new BrowserTransportRuntime({ openSessionChannelPort: () => undefined, pageReload: QUIET_PAGE_RELOAD, readSession })
        );
        const current = createMemberRoomSnapshot();
        stateMocks.groups.push(current);
        stateMocks.repositoriesConfigured = true;
        let session = stateMocks.session;
        const store = new RoomStateStore({ runtime, readSession: () => session, stateCache: createRallarStateCacheReadPort() });
        expect(store.resolveCurrentRoomRef()).toEqual(current.group);
        expect(store.selectedRoom()).toBeUndefined();
        store.setCurrentRoom(current);
        const previous = store.selectedRoom();
        store.clearCurrentRoomIfMatches(current.group, true);
        expect(store.selectedRoom()).toBeUndefined();
        store.setCurrentRoom(current);
        expect(store.selectedRoom()).toEqual(previous);
        expect(store.selectedRoom()).not.toBe(previous);
        runtime.clearCurrentRoom();
        expect(store.selectedRoom()).toEqual(previous);
        store.resumeSelection({ ...current, group: { ...current.group, groupId: 'another' } });
        expect(runtime.currentRoomRef()).toBeUndefined();
        store.resumeSelection(current);
        expect(runtime.currentRoomRef()).toMatchObject(previous ?? {});
        runtime.clearCurrentRoom();
        store.departRoom(current.group);
        expect(store.selectedRoom()).toBeUndefined();
        store.setCurrentRoom(current);
        session = { ...session, sessionId: 'replacement' };
        expect(store.selectedRoom()).toBeUndefined();
    });

    it('still shows the selected room once its connection ended, while the cached room lists the page', () => {
        const runtime = new BrowserFacadeRuntimeState(
            new BrowserTransportRuntime({ openSessionChannelPort: () => undefined, pageReload: QUIET_PAGE_RELOAD, readSession })
        );
        const earlier = createRoomSnapshot({ groupId: 'earlier', displayName: 'Earlier' });
        const selected = createRoomSnapshot({ groupId: 'selected', displayName: 'Selected' });
        stateMocks.groups.push(earlier, selected);
        stateMocks.repositoriesConfigured = true;
        const store = new RoomStateStore({
            runtime,
            readSession: () => stateMocks.session,
            stateCache: createRallarStateCacheReadPort()
        });
        store.setCurrentRoom(selected);

        runtime.clearCurrentRoom();

        expect(store.state().currentRoom).toBe(selected);
        stateMocks.groups[1] = createRoomSnapshot({ groupId: 'selected', displayName: 'Selected', sessionIds: [] });
        // On its way back to the selected room, the page does not show the earlier one in its place.
        expect(store.state().currentRoom).toBeUndefined();
    });

    it('projects active members and orders display names before username fallbacks', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const facade = createRallarFacade();
        const current = createMemberRoomSnapshot();
        const aliceClient = createClient('alice', 'Zulu Display');
        const bobClient = createClient('bob', null);
        stateMocks.repositoriesConfigured = true;
        stateMocks.groups.push(current);
        stateMocks.clients.push(bobClient, aliceClient);

        facade.setDefaults({ applicationId: 'app-1', workspaceId: 'workspace-1' });

        expect(facade.rooms.state().members).toEqual([
            {
                principalId: 'bob',
                username: 'Alpha Username',
                displayName: undefined,
                role: 'member',
                status: 'active',
                isOwner: false,
                isOnline: false,
                sessionIds: [],
                topicGrants: {}
            },
            {
                principalId: 'charlie',
                username: 'charlie',
                displayName: undefined,
                role: 'member',
                status: 'left',
                isOwner: false,
                isOnline: false,
                sessionIds: [],
                topicGrants: {}
            },
            {
                principalId: 'alice',
                username: 'alice',
                displayName: 'Zulu Display',
                role: 'owner',
                status: 'active',
                isOwner: true,
                isOnline: true,
                sessionIds: ['session-1'],
                topicGrants: {}
            }
        ]);
    });

    it('uses the highest-revision principal snapshot before accepting the default scope', () => {
        const runtime = new BrowserFacadeRuntimeState(
            new BrowserTransportRuntime({ openSessionChannelPort: () => undefined, pageReload: QUIET_PAGE_RELOAD, readSession })
        );
        const current = createMemberRoomSnapshot();
        const lowerRevisionDefaultAlice = createClient('alice', 'Default Alice');
        const higherRevisionOtherScopeAlice = createClient('alice', 'Other Alice', {
            applicationId: 'app-2',
            workspaceId: 'workspace-2',
            stateRevision: 3
        });
        const higherRevisionDefaultBob = createClient('bob', 'Default Bob', { stateRevision: 4 });
        const lowerRevisionOtherScopeBob = createClient('bob', 'Other Bob', {
            applicationId: 'app-2',
            workspaceId: 'workspace-2',
            stateRevision: 2
        });
        stateMocks.groups.push(current);
        stateMocks.clients.push(
            higherRevisionOtherScopeAlice,
            higherRevisionDefaultBob,
            lowerRevisionDefaultAlice,
            lowerRevisionOtherScopeBob
        );
        stateMocks.repositoriesConfigured = true;
        const store = new RoomStateStore({
            runtime,
            readSession: () => stateMocks.session,
            stateCache: createRallarStateCacheReadPort()
        });

        runtime.setDefaults({ applicationId: 'app-1', workspaceId: 'workspace-1' });

        expect(store.state().members).toEqual([
            expect.objectContaining({
                principalId: 'alice',
                username: 'alice',
                displayName: undefined
            }),
            expect.objectContaining({
                principalId: 'charlie',
                username: 'charlie',
                displayName: undefined
            }),
            expect.objectContaining({
                principalId: 'bob',
                username: 'Alpha Username',
                displayName: 'Default Bob'
            })
        ]);
    });

    it('preserves the selected current room when defaults move to another scope', () => {
        const runtime = new BrowserFacadeRuntimeState(
            new BrowserTransportRuntime({ openSessionChannelPort: () => undefined, pageReload: QUIET_PAGE_RELOAD, readSession })
        );
        const current = createRoomSnapshot({ groupId: 'scope-a-room', displayName: 'Scope A Room' });
        const visible = createRoomSnapshot({
            groupId: 'scope-b-room',
            displayName: 'Scope B Room',
            scope: { applicationId: 'app-2', workspaceId: 'workspace-2' },
            sessionIds: []
        });
        stateMocks.groups.push(current, visible);
        stateMocks.repositoriesConfigured = true;
        const store = new RoomStateStore({
            runtime,
            readSession: () => stateMocks.session,
            stateCache: createRallarStateCacheReadPort()
        });
        runtime.setDefaults({ applicationId: 'app-1', workspaceId: 'workspace-1' });
        runtime.setCurrentRoom(current);
        const before = store.state();

        runtime.setDefaults({ applicationId: 'app-2', workspaceId: 'workspace-2' });
        const after = store.state();

        expect(before.rooms.map((room) => room.roomId)).toEqual(['scope-a-room']);
        expect(before.currentRoom).toBe(current);
        expect(after.rooms.map((room) => room.roomId)).toEqual(['scope-b-room']);
        expect(after.currentRoomRef).toBe(before.currentRoomRef);
        expect(after.currentRoomId).toBe(before.currentRoomId);
        expect(after.currentRoom).toBe(before.currentRoom);
        expect(after.members).toEqual(before.members);
    });

    it('selects the session room when the canonical current room ref is absent', () => {
        const runtime = new BrowserFacadeRuntimeState(
            new BrowserTransportRuntime({ openSessionChannelPort: () => undefined, pageReload: QUIET_PAGE_RELOAD, readSession })
        );
        const sessionRoom = createRoomSnapshot({ groupId: 'session-room', displayName: 'Session Room' });
        stateMocks.groups.push(sessionRoom);
        stateMocks.repositoriesConfigured = true;
        const store = new RoomStateStore({
            runtime: {
                currentRoomRef: () => undefined,
                setCurrentRoom: runtime.setCurrentRoom,
                clearCurrentRoomIfMatches: runtime.clearCurrentRoomIfMatches,
                readDefaultScope: runtime.readDefaultScope,
                resolveOperationScope: runtime.resolveOperationScope
            },
            readSession: () => stateMocks.session,
            stateCache: createRallarStateCacheReadPort()
        });

        runtime.setDefaults({ applicationId: 'app-1', workspaceId: 'workspace-1' });

        expect(store.resolveCurrentRoomRef()).toEqual(sessionRoom.group);
    });
});

function requireConfiguredRepositories(): void {
    if (!stateMocks.repositoriesConfigured) {
        throw new Error('Repository not found: shared.repository.test-snapshots');
    }
}

interface RoomSnapshotFixtureScope {
    readonly applicationId?: string;
    readonly workspaceId?: string;
}

interface RoomSnapshotFixtureInput {
    readonly groupId: string;
    readonly displayName: string;
    readonly scope?: RoomSnapshotFixtureScope;
    readonly sessionIds?: readonly string[];
}

function createRoomSnapshot(input: RoomSnapshotFixtureInput): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({
        applicationId: input.scope?.applicationId ?? 'app-1',
        workspaceId: input.scope?.workspaceId ?? 'workspace-1',
        groupId: input.groupId,
        sessionIds: input.sessionIds ?? ['session-1']
    });
    return { ...snapshot, group: { ...snapshot.group, displayName: input.displayName } };
}

function createMemberRoomSnapshot(): GroupSnapshot {
    const snapshot = createRoomSnapshot({ groupId: 'room-1', displayName: 'Room One', sessionIds: [] });
    const scope = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
    const alice = createActiveGroupMemberFixture({
        ...scope,
        principalId: 'alice',
        role: 'owner',
        actorPrincipalId: 'alice'
    });
    const bob = createActiveGroupMemberFixture({
        ...scope,
        principalId: 'bob',
        role: 'member',
        actorPrincipalId: 'alice'
    });
    const charlie = createActiveGroupMemberFixture({
        ...scope,
        principalId: 'charlie',
        role: 'member',
        actorPrincipalId: 'alice'
    });
    const inactive: GroupMember = {
        applicationId: charlie.applicationId,
        workspaceId: charlie.workspaceId,
        groupId: charlie.groupId,
        principalId: charlie.principalId,
        role: charlie.role,
        updated: charlie.updated,
        invitedByPrincipalId: charlie.invitedByPrincipalId,
        invitationExpiresAtEpochMs: charlie.invitationExpiresAtEpochMs,
        status: 'left',
        left: snapshot.group.updated,
        joined: snapshot.group.created,
        removed: null,
        banned: null
    };
    return {
        ...snapshot,
        group: { ...snapshot.group, ownerPrincipalId: 'alice', activeMemberCount: 2 },
        members: [alice, inactive, bob],
        activeSessions: [
            createActiveGroupPresenceSessionFixture({
                ...scope,
                principalId: 'alice',
                sessionId: 'session-1'
            })
        ],
        memberCount: 2,
        onlineMemberCount: 1
    };
}

interface ClientSnapshotFixtureOptions {
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly stateRevision?: number;
}

function createClient(
    principalId: string,
    displayName: string | null,
    options: ClientSnapshotFixtureOptions = {}
): ClientSnapshot {
    const snapshot = createClientSnapshotFixture({
        applicationId: options.applicationId ?? 'app-1',
        workspaceId: options.workspaceId ?? 'workspace-1',
        principalId
    });
    return {
        ...snapshot,
        stateRevision: options.stateRevision ?? snapshot.stateRevision,
        principal: {
            ...snapshot.principal,
            username: principalId === 'bob' ? 'Alpha Username' : principalId,
            displayName
        }
    };
}
