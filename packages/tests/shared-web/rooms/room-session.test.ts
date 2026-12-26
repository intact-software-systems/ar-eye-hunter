import {
    afterEach,
    beforeEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupTopologyManagementView } from '@shared/api/graph-topology-management-types.ts';
import type { GroupPublicationTopicPermissions } from '@shared/api/group-publication/group-publication-grants.ts';
import { toCanonicalGroupRef, type GroupRef, type GroupSnapshot } from '@shared/api/group-types.ts';
import { isRallarValidationError } from '@shared/api/rallar-validation.ts';
import { ObservableValueEventType } from '@shared/cache/RepositoryInterfaces.ts';
import {
    findGroupStateSnapshotByRef,
    onGroupStateSnapshotChange,
    waitForGroupStateSnapshotChangesIdle
} from '@shared/repository/group-state-snapshots-repository.ts';
import { configureOverlayRepositories } from '@shared/repository/overlays-repository.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { createAuditStampFixture } from '../authoritative-group-fixtures.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import {
    createRoomSnapshot,
    getRoomWorkflowMocks,
    resetRoomWorkflowTestRuntime,
    seedRoomSnapshots
} from './room-workflow-test-runtime.ts';

installFakeBroadcastChannelPerTest();

beforeEach(() => {
    resetRoomWorkflowTestRuntime();
    configureOverlayRepositories({
        plannedOverlays: { ttlMs: 60_000 },
        acceptedOverlays: { ttlMs: 60_000 },
        nowEpochMs: Date.now
    });
});
afterEach(() => vi.unstubAllGlobals());

it('binds a session to the selected room snapshot', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const snapshot = createRoomSnapshot('room-1', ['session-1']);
    seedRoomSnapshots([snapshot]);

    const session = createRallarFacade().rooms.session('room-1');

    expect(session.roomRef).toEqual(toCanonicalGroupRef(snapshot.group));
    expect(session.snapshot()).toBe(snapshot);
});

it('reports a structured validation issue when no room session can be resolved', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    let thrown: Error | undefined;

    try {
        createRallarFacade().rooms.session();
    }
    catch (error) {
        thrown = toError(error);
    }

    expect(isRallarValidationError(thrown)).toBe(true);
    expect(thrown).toMatchObject({
        issues: [
            {
                path: '$.roomRef',
                code: 'missing-room-ref',
                message: 'Cannot create room session: no scoped room reference.'
            }
        ]
    });
});

it('refreshes a bound room and its current topology', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    configureApiClient({ apiBaseUrl: 'https://api.example.test' });
    const observed = createRoomSnapshot('room-1', ['session-1']);
    const current = {
        ...observed,
        group: {
            ...observed.group,
            snapshotVersion: observed.group.snapshotVersion + 1
        },
        causalRevision: {
            groupRevision: observed.causalRevision.groupRevision + 1,
            presenceRevision: observed.causalRevision.presenceRevision
        }
    };
    const topology = createEmptyTopology(current.group);
    seedRoomSnapshots([observed]);
    let groupReadObserved = false;
    let topologyReadObserved = false;
    const fetchMock = vi.fn(async (
        input: RequestInfo | URL,
        _init?: RequestInit
    ) => {
        if (String(input).endsWith('/topology')) {
            if (!groupReadObserved) {
                throw new Error('Topology was read before the current group snapshot.');
            }
            topologyReadObserved = true;
            return new Response(JSON.stringify(topology), {
                status: 200,
                headers: { 'content-type': 'application/json' }
            });
        }
        groupReadObserved = true;
        return new Response(JSON.stringify(current), {
            status: 200,
            headers: {
                'cache-control': 'no-store',
                'content-type': 'application/json',
                'rallar-state-source': 'durable',
                'rallar-group-revision': String(current.causalRevision.groupRevision),
                'rallar-presence-revision': String(current.causalRevision.presenceRevision)
            }
        });
    });
    vi.stubGlobal('fetch', fetchMock);

    const refreshed = await createRallarFacade().rooms.session(observed.group).refresh();

    expect(groupReadObserved).toBe(true);
    expect(topologyReadObserved).toBe(true);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
        'https://api.example.test/api/state/apps/app-1/workspaces/workspace-1/groups/room-1'
    );
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
        'https://api.example.test/api/state/apps/app-1/workspaces/workspace-1/groups/room-1/topology'
    );
    const request = fetchMock.mock.calls[0]?.[1];
    const headers = new Headers(request?.headers);
    expect(headers.get('authorization')).toBe('Bearer token-1');
    expect(headers.get('x-client-id')).toBe('principal-1');
    expect(refreshed.snapshot()).toEqual(current);
});

it('conditionally cleans a targeted 404 and rethrows the original HTTP error', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    configureApiClient({ apiBaseUrl: 'https://api.example.test' });
    const observed = createRoomSnapshot('room-1', ['session-1']);
    seedRoomSnapshots([observed]);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('missing', { status: 404 })));

    const session = createRallarFacade().rooms.session(observed.group);
    let thrown: Error | undefined;
    try {
        await session.refresh();
    }
    catch (error) {
        thrown = toError(error);
    }

    expect(thrown).toBeInstanceOf(ApiHttpError);
    expect(thrown).toMatchObject({ status: 404 });
    expect(session.snapshot()).toBeUndefined();
});

it('preserves cached room state when an obsolete session receives a delayed 404', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const observed = createRoomSnapshot('room-1', ['session-1']);
    seedRoomSnapshots([observed]);
    const requested = Promise.withResolvers<void>();
    const response = Promise.withResolvers<Response>();
    vi.stubGlobal('fetch', async () => {
        requested.resolve();
        return await response.promise;
    });
    const session = createRallarFacade().rooms.session(observed.group);
    const completion = session.refresh().then(() => undefined, toError);
    await requested.promise;
    const runtime = getRoomWorkflowMocks();
    runtime.readSession.mockReturnValue({ ...runtime.session, sessionId: 'replacement-session' });
    response.resolve(new Response('missing', { status: 404 }));
    expect(await completion).toMatchObject({ name: 'AbortError' });
    expect(findGroupStateSnapshotByRef(observed.group)).toBe(observed);
});

it('preserves a newer publication that races targeted 404 cleanup', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    configureApiClient({ apiBaseUrl: 'https://api.example.test' });
    const observed = createRoomSnapshot('room-1', ['session-1']);
    const newer = {
        ...observed,
        group: {
            ...observed.group,
            snapshotVersion: observed.group.snapshotVersion + 1
        },
        causalRevision: {
            groupRevision: observed.causalRevision.groupRevision + 1,
            presenceRevision: observed.causalRevision.presenceRevision
        }
    };
    seedRoomSnapshots([observed]);
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
            seedRoomSnapshots([newer]);
            return new Response('missing', { status: 404 });
        })
    );

    const session = createRallarFacade().rooms.session(observed.group);
    await expect(session.refresh()).rejects.toBeInstanceOf(ApiHttpError);

    expect(session.snapshot()).toBe(newer);
});

it.each(['equal', 'aborted', 'stale-session', 'wrong-scope', 'failed'] as const)(
    'renews a bound room only after a current exact authoritative acquisition: %s',
    async (outcome) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const original = createRoomSnapshot('fresh-room', ['session-1']);
        const snapshot = {
            ...original,
            activeSessions: original.activeSessions.map((session) => ({ ...session, expiresAtEpochMs: 300_000 }))
        };
        seedRoomSnapshots([snapshot]);
        await waitForGroupStateSnapshotChangesIdle();
        const events: ObservableValueEventType[] = [];
        onTestFinished(onGroupStateSnapshotChange((change) => {
            events.push(change.kind);
        }));
        const requested = Promise.withResolvers<void>();
        const response = Promise.withResolvers<Response>();
        vi.stubGlobal('fetch', (url: RequestInfo | URL) => {
            if (String(url).endsWith('/topology')) {
                return Promise.resolve(
                    new Response(JSON.stringify(createEmptyTopology(snapshot.group)), {
                        headers: { 'content-type': 'application/json' }
                    })
                );
            }
            requested.resolve();
            return response.promise;
        });
        const roomSession = createRallarFacade().rooms.session(snapshot.group);
        const controller = new AbortController();
        vi.setSystemTime(51_000);
        const refreshing = roomSession.refresh({ signal: controller.signal });
        const completion = refreshing.then(() => 'completed', (error: Error) => error);
        await requested.promise;
        if (outcome === 'aborted') {
            controller.abort();
        }
        if (outcome === 'stale-session') {
            const runtime = getRoomWorkflowMocks();
            runtime.readSession.mockReturnValue({ ...runtime.session, sessionId: 'replacement-session' });
        }
        const acquired = outcome === 'wrong-scope'
            ? { ...snapshot, group: { ...snapshot.group, workspaceId: 'wrong' } }
            : snapshot;
        response.resolve(
            outcome === 'failed' ? new Response('', { status: 503 }) : new Response(JSON.stringify(acquired), {
                headers: {
                    'content-type': 'application/json',
                    'cache-control': 'no-store',
                    'rallar-state-source': 'durable',
                    'rallar-group-revision': '1',
                    'rallar-presence-revision': '1'
                }
            })
        );
        const result = await completion;
        await waitForGroupStateSnapshotChangesIdle();
        vi.setSystemTime(62_000);
        if (outcome === 'equal') {
            expect(result).toBe('completed');
            expect(events).toEqual([ObservableValueEventType.Refreshed]);
            expect(findGroupStateSnapshotByRef(snapshot.group)).toBe(snapshot);
        }
        else {
            expect(result).toBeInstanceOf(Error);
            expect(events).toEqual([]);
            expect(findGroupStateSnapshotByRef(snapshot.group)).toBeUndefined();
        }
    }
);

function createEmptyTopology(groupRef: GroupRef): GroupTopologyManagementView {
    return {
        groupRef,
        overlayId: toScopedOverlayId(groupRef),
        snapshot: null,
        acceptedSnapshot: null,
        config: {
            serverDefaults: { topologyKind: 'auto', degreeLimit: 5, treeMinSize: 3, meshMinSize: 8, meshParamK: 2 },
            durable: null,
            temporary: null,
            requestOptions: null,
            effective: { topologyKind: 'auto', degreeLimit: 5, treeMinSize: 3, meshMinSize: 8, meshParamK: 2 }
        },
        kindFallback: null,
        pending: null
    };
}

it('gives a named room message the notification purpose on members access and passes a declared one through', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const roomRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
    seedRoomSnapshots([createRoomSnapshot('room-1', ['session-1'])]);
    const facade = createRallarFacade();
    const room = vi.spyOn(facade.messages, 'room');
    onTestFinished(() => room.mockRestore());
    const session = facade.rooms.session(roomRef);

    session.message('chat');
    session.message({
        topicId: 'room.cmd',
        typeId: 'room.cmd.v1',
        purpose: 'command',
        access: 'granted',
        durability: 'local-outbox'
    });

    const definitions = room.mock.calls.map(([definition]) => definition);
    expect(definitions).toEqual([
        { topicId: 'room.chat', typeId: 'room.chat.v1', roomRef, purpose: 'notification', access: 'members' },
        {
            topicId: 'room.cmd',
            typeId: 'room.cmd.v1',
            roomRef,
            purpose: 'command',
            access: 'granted',
            durability: 'local-outbox'
        }
    ]);
});

it('passes a declared storage choice through to the room channel', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const roomRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
    seedRoomSnapshots([createRoomSnapshot('room-1', ['session-1'])]);
    const facade = createRallarFacade();
    const room = vi.spyOn(facade.messages, 'room');
    onTestFinished(() => room.mockRestore());
    const session = facade.rooms.session(roomRef);

    session.message({
        topicId: 'room.cmd',
        typeId: 'room.cmd.v1',
        purpose: 'command',
        access: 'members',
        durability: 'local-outbox',
        onStorageUnavailable: 'volatile'
    });

    const definitions = room.mock.calls.map(([definition]) => definition);
    expect(definitions).toEqual([{
        topicId: 'room.cmd',
        typeId: 'room.cmd.v1',
        roomRef,
        purpose: 'command',
        access: 'members',
        durability: 'local-outbox',
        onStorageUnavailable: 'volatile'
    }]);
});

it('topicRole reads the session principal\'s effective role and none without a cached snapshot', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const granted = withPrincipalGrant(createRoomSnapshot('room-1', ['principal-1']), { publish: true, subscribe: true });
    const roomRef = granted.group;
    const facade = createRallarFacade();
    const session = facade.rooms.session(roomRef);

    const roles = [session.topicRole('room.feed')];
    seedRoomSnapshots([granted]);
    roles.push(session.topicRole('room.feed'), session.topicRole('room.other'));

    expect(roles).toEqual(['none', 'publisher-subscriber', 'none']);
});

it('a newer cached snapshot changes topicRole', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const before = withPrincipalGrant(createRoomSnapshot('room-1', ['principal-1']), { publish: true, subscribe: false });
    seedRoomSnapshots([before]);
    const session = createRallarFacade().rooms.session(before.group);
    const roles = [session.topicRole('room.feed')];

    seedRoomSnapshots([withPrincipalGrant(before, { publish: true, subscribe: true })]);
    roles.push(session.topicRole('room.feed'));

    expect(roles).toEqual(['publisher', 'publisher-subscriber']);
});

it('topicRole answers none when no session is signed in', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const granted = withPrincipalGrant(createRoomSnapshot('room-1', ['principal-1']), { publish: true, subscribe: true });
    seedRoomSnapshots([granted]);
    const session = createRallarFacade().rooms.session(granted.group);

    getRoomWorkflowMocks().readSession.mockReturnValue(undefined);

    expect(session.topicRole('room.feed')).toBe('none');
});

function withPrincipalGrant(snapshot: GroupSnapshot, permissions: GroupPublicationTopicPermissions): GroupSnapshot {
    return {
        ...snapshot,
        group: { ...snapshot.group, snapshotVersion: snapshot.group.snapshotVersion + 1 },
        causalRevision: { ...snapshot.causalRevision, groupRevision: snapshot.causalRevision.groupRevision + 1 },
        publicationGrants: [{
            applicationId: snapshot.group.applicationId,
            workspaceId: snapshot.group.workspaceId,
            groupId: snapshot.group.groupId,
            principalId: 'principal-1',
            topics: { 'room.feed': permissions },
            updated: createAuditStampFixture(1, 'principal-1')
        }]
    };
}
