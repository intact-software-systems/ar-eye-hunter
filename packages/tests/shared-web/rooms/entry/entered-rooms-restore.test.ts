import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

// First: its auth mock must be in place before a shared-web module binds the page's tab session (D1135).
import {
    createRoomSnapshot,
    getRoomWorkflowMocks,
    resetRoomWorkflowTestRuntime,
    seedRoomSnapshots
} from '../room-workflow-test-runtime.ts';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { RallarFacade } from '@shared-web/browser/rallar-facade-contract.ts';
import { requireRecord } from '@shared/api/exact-object-decoding.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { WebSocketClientCallbacks } from '@shared/websocket/json-web-socket-client.ts';

import { installFakeBroadcastChannelPerTest } from '../../data/rallar-data-test-runtime.ts';

const runtime = getRoomWorkflowMocks();
const scope = { applicationId: 'app-1', workspaceId: 'workspace-1' };

installFakeBroadcastChannelPerTest();

describe('the rooms a page returns to when its socket is replaced', () => {
    let server: RoomServer;

    beforeEach(async () => {
        resetRoomWorkflowTestRuntime();
        configureApiClient({ apiBaseUrl: '' });
        const actual = await vi.importActual<typeof import('@shared-web/browser/rooms/room-group-state-workflows.ts')>(
            '@shared-web/browser/rooms/room-group-state-workflows.ts'
        );
        const membership = await vi.importActual<typeof import('@shared-web/browser/rooms/room-membership-group-state-workflows.ts')>(
            '@shared-web/browser/rooms/room-membership-group-state-workflows.ts'
        );
        runtime.joinStateGroup.mockImplementation(actual.joinStateGroup);
        runtime.leaveStateGroup.mockImplementation(actual.leaveStateGroup);
        runtime.createAndJoinStateGroup.mockImplementation(actual.createAndJoinStateGroup);
        runtime.acceptStateGroupInvite.mockImplementation(membership.acceptStateGroupInvite);
        server = new RoomServer();
        vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => await server.answer(String(url), init));
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('returns to every room it joined and to one it only accepted an invite to', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        await page.rooms.join('b', { scope, leaveCurrent: false });
        await page.rooms.acceptInvite('invited', { scope });
        await expectRestored(server, page, ['a', 'b', 'invited']);
    });

    it.each([
        ['a default leave', async (page: RallarFacade) => await page.rooms.leave()],
        ['a leave that keeps the current room', async (page: RallarFacade) => await page.rooms.leave({ roomId: 'b', scope, clearCurrent: false })],
        ['a leave by room id', async (page: RallarFacade) => await page.rooms.leave('b')]
    ])('does not return to a room after %s', async (_name, leave) => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        await page.rooms.join('b', { scope, leaveCurrent: false });
        await leave(page);
        await expectRestored(server, page, ['a']);
    });

    it.each([false, true])('does not return to the room a switch left, its membership kept: %s', async (preserveCurrentMembership) => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        await page.rooms.join('b', { scope, preserveCurrentMembership });
        await expectRestored(server, page, ['b']);
    });

    it('does not return to rooms of an earlier session', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        runtime.readSession.mockReturnValue({ ...runtime.session, sessionId: 'another' });
        server.dropSocket();
        server.reopenSocket();
        await settle();
        expect(server.requestsSinceDrop()).toEqual([]);
    });

    it.each(
        [
            ['returns to its rooms and its selection', false, ['PUT a', 'PUT b']],
            ['stays out of its rooms when the application disconnected meanwhile', true, []]
        ] as const
    )('after an outage ended its connection, %s', async (_name, disconnects, writes) => {
        const page = await openPage(server);
        await page.rooms.join('b', { scope });
        await page.rooms.join('a', { scope, leaveCurrent: false });
        server.dropSocket();
        await runtime.serverClocks.at(-1)?.close(new Error('Remote clock observation has expired.'));
        if (disconnects) {
            await page.disconnect();
        }
        await page.connect();
        server.reopenSocket();
        await settle();
        expect(server.requestsSinceDrop().filter((request) => request.startsWith('PUT')).sort()).toEqual(writes);
        expect(page.rooms.selected()?.groupId).toBe(disconnects ? undefined : 'a');
        expect(page.rooms.current()?.group.groupId).toBe(disconnects ? undefined : 'a');
    });

    it('does not return to a room it switched away from while that room was still being restored', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope });
        server.fail('a', 503);
        server.dropSocket();
        server.reopenSocket();
        await vi.waitFor(() => expect(server.requestsSinceDrop()).toContain('GET a'), 8_000);
        await page.rooms.join('b', { scope });
        server.fail('a', undefined);
        await expectRestored(server, page, ['b']);
    }, 20_000);

    it('does not return to a room whose leave failed during a switch', async () => {
        const page = await openPage(server);
        await page.rooms.join('a', { scope, maxAttempts: 1 });
        server.fail('a', 503);
        await expect(page.rooms.join('b', { scope, maxAttempts: 1 })).rejects.toMatchObject({
            name: 'RallarRoomSwitchPartialFailureError'
        });
        server.fail('a', undefined);
        await expectRestored(server, page, ['b']);
    });

    it('leaves the selected room, not another one that came back first', async () => {
        const page = await openPage(server);
        await page.rooms.join('b', { scope });
        await page.rooms.join('a', { scope, leaveCurrent: false });
        server.fail('a', 503);
        server.dropSocket();
        server.reopenSocket();
        await vi.waitFor(() => expect(server.isPresent('b')).toBe(true), 8_000);
        expect(page.rooms.selected()?.groupId).toBe('a');
        expect(page.rooms.current()).toBeUndefined();
        await page.rooms.leave().catch(() => undefined);
        expect(server.isMember('b')).toBe(true);
    }, 20_000);
});

async function openPage(server: RoomServer): Promise<RallarFacade> {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const page = createRallarFacade();
    page.setDefaults(scope);
    vi.spyOn(runtime.context.middleware.webSocketQueueBox.socket, 'onWebsocketCallbacksDo').mockImplementation((id, callbacks) => {
        server.callbacks.set(id, callbacks);
        return runtime.context.middleware.webSocketQueueBox.socket;
    });
    vi.spyOn(runtime.context.middleware.ownWsConnectionGeneration, 'read').mockImplementation(async () => Either.ofRight(server.connectionGenerationId));
    vi.spyOn(runtime.context.middleware.ownWsConnectionGeneration, 'readKnown').mockImplementation(() => server.connectionGenerationId);
    onTestFinished(async () => await page.disconnect());
    await page.connect();
    server.reopenSocket();
    return page;
}

async function expectRestored(server: RoomServer, page: RallarFacade, rooms: readonly string[]): Promise<void> {
    const restored: string[] = [];
    const stop = page.rooms.onPresenceRestore((event) => {
        if (event.status === 'restored') {
            restored.push(event.roomRef.groupId);
        }
    });
    server.dropSocket();
    server.reopenSocket();
    await vi.waitFor(() => expect(restored.length).toBeGreaterThanOrEqual(rooms.length), 8_000);
    await settle();
    stop();
    expect([...restored].sort()).toEqual([...rooms].sort());
    expect(server.presentRooms()).toEqual([...rooms].sort());
}

async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 50));
}

interface ServedRoom {
    readonly snapshot: GroupSnapshot;
    readonly member: boolean;
}

/** Holds each room's membership and this session's presence, as the API answers them. */
class RoomServer {
    readonly callbacks = new Map<string, WebSocketClientCallbacks>();
    connectionGenerationId = 'socket-1';
    private sockets = 1;
    private readonly rooms = new Map<string, ServedRoom>();
    private readonly failures = new Map<string, number>();
    private requests: string[] = [];

    fail(room: string, status: number | undefined): void {
        if (status === undefined) {
            this.failures.delete(room);
        }
        else {
            this.failures.set(room, status);
        }
    }

    dropSocket(): void {
        this.requests = [];
        for (const [id, room] of this.rooms) {
            this.rooms.set(id, { ...room, snapshot: withPresence(room.snapshot, undefined) });
        }
        // The room's other members hear the departure, so the page's cached rooms no longer list it either.
        seedRoomSnapshots([...this.rooms.values()].map((room) => room.snapshot));
        this.connectionGenerationId = `socket-${++this.sockets}`;
        this.callbacks.forEach((callbacks) => callbacks.onClose?.(new CloseEvent('close', { code: 1006 })));
    }

    reopenSocket(): void {
        this.callbacks.forEach((callbacks) => callbacks.onOpen?.(new Event('open')));
    }

    requestsSinceDrop(): readonly string[] {
        return this.requests;
    }

    isMember(id: string): boolean {
        return this.rooms.get(id)?.member ?? false;
    }

    isPresent(id: string): boolean {
        return this.rooms.get(id)?.snapshot.activeSessions.some((row) => row.sessionId === 'session-1') ?? false;
    }

    presentRooms(): readonly string[] {
        return [...this.rooms.keys()].filter((id) => this.isPresent(id)).sort();
    }

    async answer(url: string, init?: RequestInit): Promise<Response> {
        const id = /\/groups\/([^/?]+)/.exec(url)?.[1] ?? '';
        const method = init?.method ?? 'GET';
        this.requests.push(`${method} ${id}`);
        const failure = this.failures.get(id);
        if (failure !== undefined) {
            return new Response('failed', { status: failure });
        }
        const room = this.rooms.get(id) ?? { snapshot: withPresence(createRoomSnapshot(id, ['other', 'session-1']), undefined), member: false };
        const next = answerRoom(room, url, method, init);
        this.rooms.set(id, next);
        return toResponse(next.snapshot);
    }
}

function answerRoom(room: ServedRoom, url: string, method: string, init: RequestInit | undefined): ServedRoom {
    if (method === 'GET') {
        return room;
    }
    if (url.includes('/members/')) {
        return { member: false, snapshot: withPresence(room.snapshot, undefined) };
    }
    if (method === 'PUT') {
        return { member: true, snapshot: withPresence(room.snapshot, requireRecord(JSON.parse(String(init?.body)), 'Presence')) };
    }
    if (url.includes('/disconnect/')) {
        return { ...room, snapshot: withPresence(room.snapshot, undefined) };
    }
    return { ...room, member: true };
}

function withPresence(snapshot: GroupSnapshot, request: Readonly<Record<string, unknown>> | undefined): GroupSnapshot {
    const others = snapshot.activeSessions.filter((row) => row.sessionId !== 'session-1');
    const [template] = createRoomSnapshot(snapshot.group.groupId, ['session-1']).activeSessions;
    const presenceRevision = snapshot.causalRevision.presenceRevision + 1;
    return {
        ...snapshot,
        causalRevision: { ...snapshot.causalRevision, presenceRevision },
        group: { ...snapshot.group, presenceVersion: presenceRevision },
        onlineMemberCount: others.length + (request ? 1 : 0),
        activeSessions: request
            ? [...others, {
                ...template,
                generationId: String(request.generationId),
                connectionGenerationId: String(request.connectionGenerationId),
                expiresAtEpochMs: Number(request.expiresAtEpochMs)
            }]
            : others
    };
}

function toResponse(snapshot: GroupSnapshot): Response {
    return Response.json(snapshot, {
        headers: {
            'cache-control': 'no-store',
            'rallar-state-source': 'durable',
            'rallar-group-revision': String(snapshot.causalRevision.groupRevision),
            'rallar-presence-revision': String(snapshot.causalRevision.presenceRevision)
        }
    });
}
