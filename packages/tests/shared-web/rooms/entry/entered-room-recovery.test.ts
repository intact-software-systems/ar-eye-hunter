import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';
import { createDefaultBrowserServerClockFixture } from '../../connection/browser-server-clock-fixture.ts';

import { decodeJsonWireText } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { EnteredRoomRecovery } from '@shared-web/browser/rooms/entry/entered-room-recovery.ts';
import type { RallarRoomPresenceRestoreEvent } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import type { RallarGroupPresencePolicy } from '@shared-web/browser/session/group-presence-policy.ts';
import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import { createManualTimers } from '../../../shared/resilience/manual-timers.ts';
import { createDefaultApiMiddlewareTestDouble } from '../../api-middleware-test-double.ts';
import { createGroupSnapshotFixture } from '../../authoritative-group-fixtures.ts';

const room = { applicationId: 'app', workspaceId: 'workspace', groupId: 'selected' };
const initial = createGroupSnapshotFixture({ ...room, sessionIds: ['owner', 'watcher'] });
const snapshot: GroupSnapshot = {
    ...initial,
    onlineMemberCount: 1,
    members: initial.members.map((member) => member.principalId === 'watcher' ? { ...member, role: 'spectator' } : member),
    activeSessions: initial.activeSessions.filter((row) => row.principalId !== 'watcher')
};

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

function fixture(groupPresence?: RallarGroupPresencePolicy) {
    configureApiClient({ apiBaseUrl: '' });
    const timers = createManualTimers(0);
    const serverTime = createDefaultBrowserServerClockFixture(() => timers.nowMs());
    let ctx = createDefaultApiMiddlewareTestDouble({
        serverTime,
        session: { clientId: 'watcher', sessionId: 'watcher' },
        middleware: { heartbeat: { groupPresence } }
    });
    let entered: readonly GroupRef[] = [room];
    let cached: readonly GroupSnapshot[] = [];
    let session = ctx.session;
    const adopted: GroupSnapshot[] = [];
    const restores: RallarRoomPresenceRestoreEvent[] = [];
    const owner = new EnteredRoomRecovery({
        leaving: () => entered.slice(-1),
        entered: () => entered,
        depart: (left) => {
            entered = entered.filter((candidate) => candidate !== left);
        },
        refuse: () => {},
        resumeSelection: () => {},
        departEveryRoom: () => {
            entered = [];
        },
        findSnapshot: (wanted) => cached.find((candidate) => candidate.group.groupId === wanted.groupId),
        timers,
        newPresenceGenerationId: () => crypto.randomUUID(),
        requireSession: () => session,
        connect: async () => ctx,
        readPublicationKey: async () => null,
        acceptSnapshots: async (input) => {
            input.assertCurrent?.();
            expect(input.currentRoom).toBeUndefined();
            adopted.push(...input.groups);
        }
    });
    owner.onRestore((event) => {
        restores.push(event);
    });
    return {
        owner,
        restores,
        get entered() {
            return entered;
        },
        enter(...rooms: readonly GroupRef[]) {
            entered = rooms;
        },
        observe(...snapshots: readonly GroupSnapshot[]) {
            cached = snapshots;
            owner.observePresence(ctx);
        },
        observeRooms(...snapshots: readonly GroupSnapshot[]) {
            cached = snapshots;
            owner.observeRooms(session);
        },
        get context() {
            return ctx;
        },
        adopted,
        serverTime,
        timers,
        select(ref: GroupRef | undefined) {
            entered = ref ? [ref] : [];
        },
        logout() {
            session = { ...session, sessionId: 'replacement' };
        },
        replaceSession() {
            ctx = createDefaultApiMiddlewareTestDouble({
                serverTime,
                session: { clientId: 'watcher', sessionId: 'replacement' },
                middleware: { heartbeat: { groupPresence } }
            });
            session = ctx.session;
        }
    };
}

function atPresenceRevision(body: GroupSnapshot, presenceRevision: number): GroupSnapshot {
    return {
        ...body,
        causalRevision: { ...body.causalRevision, presenceRevision },
        group: { ...body.group, presenceVersion: presenceRevision }
    };
}

function pointRead(body: GroupSnapshot): Response {
    return Response.json(body, {
        headers: {
            'cache-control': 'no-store',
            'rallar-state-source': 'durable',
            'rallar-group-revision': String(body.causalRevision.groupRevision),
            'rallar-presence-revision': String(body.causalRevision.presenceRevision)
        }
    });
}

it('restores only the selected spectator presence before a concurrent departure reads its generation', async () => {
    const test = fixture();
    const issued = Promise.withResolvers<void>();
    const receipt = Promise.withResolvers<void>();
    const paths: string[] = [];
    vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
        paths.push(String(url));
        if (init?.method === 'GET') {
            return pointRead(snapshot);
        }
        const { generationId, connectionGenerationId } = decodePresenceRequest(init?.body);
        expect(connectionGenerationId).toBe('ws-generation-watcher');
        issued.resolve();
        await receipt.promise;
        return Response.json({
            ...snapshot,
            onlineMemberCount: 2,
            activeSessions: [...snapshot.activeSessions, { ...initial.activeSessions[1], generationId, connectionGenerationId }]
        });
    });
    test.owner.onSocket('close');
    test.owner.onSocket('open');
    test.owner.onSocket('connected');
    await issued.promise;
    const leaving = test.owner.changeRoom([], async () => {
        expect(test.adopted.at(-1)?.members.find((member) => member.principalId === 'watcher')?.role).toBe('spectator');
        test.select(undefined);
    });
    receipt.resolve();
    await leaving;
    expect(paths).toEqual([
        '/api/state/apps/app/workspaces/workspace/groups/selected',
        expect.stringMatching(/^\/api\/state\/apps\/app\/workspaces\/workspace\/groups\/selected\/sessions\/watcher\/requests\/[^/]+$/)
    ]);
});

it.each(['revoked', 'logout', 'clock closed', 'same-room-reselected'] as const)('refuses presence after %s during the point read', async (reason) => {
    const test = fixture();
    const issued = Promise.withResolvers<void>();
    const response = Promise.withResolvers<Response>();
    const methods: string[] = [];
    vi.stubGlobal('fetch', async (_url: RequestInfo | URL, init?: RequestInit) => {
        methods.push(init?.method ?? 'GET');
        issued.resolve();
        return await response.promise;
    });
    test.owner.onSocket('close');
    test.owner.onSocket('open');
    await issued.promise;
    if (reason === 'clock closed') {
        await test.serverTime.close();
    }
    if (reason === 'logout') {
        test.logout();
    }
    if (reason === 'same-room-reselected') {
        test.select({ ...room });
    }
    const revoked = createGroupSnapshotFixture({ ...room, sessionIds: ['owner'] });
    response.resolve(pointRead(reason === 'revoked' ? revoked : snapshot));
    await test.owner.changeRoom([], async () => {});
    expect(methods).toEqual(['GET']);
    expect(test.adopted).toEqual(reason === 'revoked' ? [revoked] : []);
});

it('never recovers a membership inferred from elsewhere or a room selected after the outage', async () => {
    const test = fixture();
    const paths: string[] = [];
    vi.stubGlobal('fetch', async (url: RequestInfo | URL) => {
        paths.push(String(url));
        return pointRead(snapshot);
    });
    test.select(undefined);
    test.owner.onSocket('close');
    test.select(room);
    test.owner.onSocket('open');
    await test.owner.changeRoom([], async () => {});
    expect(paths).toEqual([]);
});

it('restores an authorized selected room after silent expiry without a socket-close event', async () => {
    const test = fixture();
    const methods: string[] = [];
    vi.stubGlobal('fetch', async (_url: RequestInfo | URL, init?: RequestInit) => {
        methods.push(init?.method ?? 'GET');
        if (init?.method === 'GET') {
            return pointRead(snapshot);
        }
        const { generationId, connectionGenerationId } = decodePresenceRequest(init?.body);
        return Response.json({
            ...snapshot,
            onlineMemberCount: 2,
            activeSessions: [...snapshot.activeSessions, { ...initial.activeSessions[1], generationId, connectionGenerationId }]
        });
    });
    test.owner.onSocket('connected');
    test.observe(snapshot);
    await test.owner.changeRoom([], async () => {});
    expect(methods).toEqual(['GET', 'PUT']);
    expect(test.adopted.at(-1)?.activeSessions.some((row) => row.principalId === 'watcher')).toBe(true);
});

it.each(['delayed receipt', 'lost receipt', 'expired rejection'] as const)('resolves an expired %s before issuing fresh presence', async (failure) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const test = fixture({ leaseMs: 8_000, renewalIntervalMs: 1_000, requestTimeoutMs: 2_000, retryMs: 500 });
    const issued = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const requests: { url: string; body: string; }[] = [];
    vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'GET') {
            return pointRead(snapshot);
        }
        const request = decodePresenceRequest(init?.body);
        requests.push({ url: String(url), body: String(init?.body) });
        if (requests.length === 1) {
            issued.resolve();
            await release.promise;
            if (failure === 'lost receipt') {
                throw new TypeError('Committed receipt was lost.');
            }
            if (failure === 'expired rejection') {
                return new Response('Presence expiry has elapsed.', { status: 400 });
            }
        }
        return Response.json({
            ...snapshot,
            onlineMemberCount: 2,
            activeSessions: [...snapshot.activeSessions, { ...initial.activeSessions[1], ...request }]
        });
    });
    test.owner.onSocket('connected');
    test.observe(snapshot);
    await issued.promise;
    await test.timers.advance(8_000);
    release.resolve();
    await test.owner.changeRoom([], async () => {});
    expect(test.adopted).toEqual([]);
    if (failure === 'lost receipt') {
        expect(requests[1]).toEqual(requests[0]);
    }
    await test.timers.advance(1_000);
    await test.owner.changeRoom([], async () => {});
    expect(requests.at(-1)?.url).not.toBe(requests[0].url);
    const restored = test.adopted.at(-1)?.activeSessions.find((row) => row.principalId === 'watcher');
    expect(restored?.expiresAtEpochMs).toBe(17_000);
});

it('aborts a stalled presence write at the configured deadline without adopting it', async () => {
    const test = fixture({ leaseMs: 1_000, renewalIntervalMs: 100, requestTimeoutMs: 50, retryMs: 50 });
    const aborted = Promise.withResolvers<void>();
    const methods: string[] = [];
    vi.stubGlobal('fetch', async (_url: RequestInfo | URL, init?: RequestInit) => {
        methods.push(init?.method ?? 'GET');
        if (init?.method === 'GET') {
            return pointRead(snapshot);
        }
        const signal = init?.signal;
        if (!signal) {
            throw new Error('Presence recovery must supply cancellation to HTTP.');
        }
        signal.throwIfAborted();
        return await new Promise<Response>((_resolve, reject) => {
            signal.addEventListener('abort', () => {
                aborted.resolve();
                reject(signal.reason);
            }, { once: true });
        });
    });
    test.owner.onSocket('connected');
    test.observe(snapshot);
    await aborted.promise;
    test.select(undefined);
    await test.owner.changeRoom([], async () => {});
    expect(methods).toEqual(['GET', 'PUT']);
    expect(test.adopted).toEqual([]);
}, 1_000);

it.each(['selection', 'session'] as const)('does not let an unresolved receipt block a new %s', async (replacement) => {
    const issued = Promise.withResolvers<void>();
    const test = fixture({ leaseMs: 8_000, renewalIntervalMs: 1_000, requestTimeoutMs: 2_000, retryMs: 500 });
    let unavailable = true;
    let firstRead = true;
    let current = snapshot;
    const writes: string[] = [];
    vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'GET') {
            if (!firstRead && unavailable) {
                return new Response('Unavailable', { status: 503 });
            }
            firstRead = false;
            return pointRead(current);
        }
        writes.push(String(url));
        if (unavailable) {
            issued.resolve();
            throw new TypeError('Receipt lost');
        }
        const request = decodePresenceRequest(init?.body);
        return Response.json({
            ...current,
            onlineMemberCount: 2,
            activeSessions: [...current.activeSessions, {
                ...initial.activeSessions[1],
                groupId: current.group.groupId,
                sessionId: replacement === 'session' ? 'replacement' : 'watcher',
                ...request
            }]
        });
    });
    test.owner.onSocket('connected');
    test.observe(snapshot);
    await issued.promise;
    await expect(test.owner.changeRoom([], async () => {})).rejects.toMatchObject({ status: 503 });
    unavailable = false;
    if (replacement === 'selection') {
        const next = { ...room, groupId: 'another' };
        current = {
            ...snapshot,
            group: { ...snapshot.group, ...next },
            members: snapshot.members.map((member) => ({ ...member, groupId: next.groupId })),
            activeSessions: snapshot.activeSessions.map((row) => ({ ...row, groupId: next.groupId }))
        };
        test.select(next);
    }
    else {
        test.replaceSession();
    }
    await test.owner.changeRoom([], async () => {});
    test.observe(current);
    await test.timers.advance(1_000);
    await test.owner.changeRoom([], async () => {});
    const restored = test.adopted.at(-1);
    expect(restored?.group.groupId).toBe(current.group.groupId);
    expect(restored?.activeSessions.find((row) => row.principalId === 'watcher')?.sessionId)
        .toBe(replacement === 'session' ? 'replacement' : 'watcher');
    expect(writes).toHaveLength(2);
    expect(writes[1]).not.toBe(writes[0]);
});

it('recovers the committed generation after all PUT replies are lost before switching rooms', async () => {
    const test = fixture();
    const issued = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let durable = snapshot;
    const identities = new Set<string>();
    vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'GET') {
            return pointRead(durable);
        }
        identities.add(String(url));
        const { generationId, connectionGenerationId } = decodePresenceRequest(init?.body);
        durable = {
            ...snapshot,
            onlineMemberCount: 2,
            activeSessions: [...snapshot.activeSessions, { ...initial.activeSessions[1], generationId, connectionGenerationId }]
        };
        issued.resolve();
        await release.promise;
        throw new TypeError('Connection lost after commit');
    });
    test.owner.onSocket('close');
    test.owner.onSocket('open');
    await issued.promise;
    const leaving = test.owner.changeRoom([], async () => {
        expect(test.adopted).toEqual([durable]);
        test.select(undefined);
    });
    release.resolve();
    await leaving;
    expect(identities.size).toBe(1);
});

it('does not hold a replacement account behind a previous account’s outstanding read', async () => {
    const test = fixture();
    const issued = Promise.withResolvers<void>();
    const reply = Promise.withResolvers<Response>();
    vi.stubGlobal('fetch', async () => {
        issued.resolve();
        return await reply.promise;
    });
    test.owner.onSocket('close');
    test.owner.onSocket('open');
    await issued.promise;
    test.logout();
    await test.owner.changeRoom([], async () => test.select(undefined));
    reply.resolve(pointRead(snapshot));
    expect(test.adopted).toEqual([]);
});

it('retries a transiently failed restore on the same socket instead of staying absent', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const test = fixture();
    let unavailable = 3;
    const reads = Promise.withResolvers<void>();
    const methods: string[] = [];
    vi.stubGlobal('fetch', async (_url: RequestInfo | URL, init?: RequestInit) => {
        methods.push(init?.method ?? 'GET');
        if (init?.method === 'GET') {
            if (unavailable > 0) {
                unavailable--;
                if (unavailable === 0) {
                    reads.resolve();
                }
                return new Response('unavailable', { status: 503 });
            }
            return pointRead(snapshot);
        }
        const { generationId, connectionGenerationId } = decodePresenceRequest(init?.body);
        return Response.json({
            ...snapshot,
            onlineMemberCount: 2,
            activeSessions: [...snapshot.activeSessions, { ...initial.activeSessions[1], generationId, connectionGenerationId }]
        });
    });
    test.owner.onSocket('close');
    test.owner.onSocket('open');
    await reads.promise;
    await test.owner.changeRoom([], async () => {});
    expect(test.adopted).toEqual([]);
    await test.timers.advance(1_000);
    await test.owner.changeRoom([], async () => {});
    expect(methods).toEqual(['GET', 'GET', 'GET', 'GET', 'PUT']);
    expect(test.adopted.at(-1)?.activeSessions.some((row) => row.principalId === 'watcher')).toBe(true);
});

it('adopts the written generation once the presence summary catches up with a reply that omits it', async () => {
    const warnings: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((message: string, error: Error) => {
        warnings.push(`${message}: ${error.message}`);
    });
    const test = fixture();
    const reads: string[] = [];
    let summarised = snapshot;
    const written = atPresenceRevision(snapshot, 5);
    vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'GET') {
            reads.push(String(url));
            return pointRead(summarised);
        }
        const { generationId, connectionGenerationId } = decodePresenceRequest(init?.body);
        // The presence row commits before the worker rebuilds the summary the reply is read from.
        summarised = {
            ...atPresenceRevision(snapshot, 6),
            onlineMemberCount: 2,
            activeSessions: [...snapshot.activeSessions, { ...initial.activeSessions[1], generationId, connectionGenerationId }]
        };
        return Response.json(written);
    });
    test.owner.onSocket('close');
    test.owner.onSocket('open');
    await test.owner.changeRoom([], async () => {});
    expect(warnings).toEqual([]);
    expect(test.adopted).toEqual([summarised]);
    expect(reads.at(-1)).toContain('minPresenceRevision=5');
});

it('ends the attempt without polling when the reply names another room', async () => {
    const warnings: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((message: string, error: Error) => {
        warnings.push(`${message}: ${error.message}`);
    });
    const test = fixture();
    const methods: string[] = [];
    vi.stubGlobal('fetch', async (_url: RequestInfo | URL, init?: RequestInit) => {
        methods.push(init?.method ?? 'GET');
        if (init?.method === 'GET') {
            return pointRead(snapshot);
        }
        return Response.json({ ...snapshot, group: { ...snapshot.group, workspaceId: 'elsewhere' } });
    });
    test.owner.onSocket('close');
    test.owner.onSocket('open');
    await test.owner.changeRoom([], async () => {});
    expect(warnings).toEqual([
        'Room presence restore failed: The room did not confirm presence on the replacement socket.'
    ]);
    expect(methods).toEqual(['GET', 'PUT']);
    expect(test.adopted).toEqual([]);
});

interface DecodedPresenceRequest {
    readonly generationId: string;
    readonly connectionGenerationId: string;
    readonly expiresAtEpochMs: number;
}

function decodePresenceRequest(body: RequestInit['body']): DecodedPresenceRequest {
    const parsed = decodeJsonWireText(String(body));
    if (
        !isApiJsonObject(parsed) || typeof parsed.generationId !== 'string' ||
        typeof parsed.connectionGenerationId !== 'string' || typeof parsed.expiresAtEpochMs !== 'number'
    ) {
        throw new Error('Expected a complete presence request.');
    }
    return {
        generationId: parsed.generationId,
        connectionGenerationId: parsed.connectionGenerationId,
        expiresAtEpochMs: parsed.expiresAtEpochMs
    };
}

it('withholds a replacement lease when clock uncertainty consumes its useful lifetime', async () => {
    const test = fixture({ leaseMs: 250, requestTimeoutMs: 50, renewalIntervalMs: 50, retryMs: 20 });
    vi.spyOn(test.serverTime, 'readWindow').mockReturnValue(Either.ofRight({ earliestEpochMs: 999999, latestEpochMs: 1000306 }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const writes: string[] = [];
    vi.stubGlobal('fetch', async (_url: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'PUT') {
            writes.push(String(init.body));
            return new Response(null, { status: 400 });
        }
        return pointRead(snapshot);
    });
    test.owner.onSocket('connected');
    test.observe(snapshot);
    await test.owner.changeRoom([], async () => {});
    expect(writes).toEqual([]);
});

const second = { ...room, groupId: 'second' };

function inRoom(ref: GroupRef, body: GroupSnapshot = snapshot): GroupSnapshot {
    return {
        ...body,
        group: { ...body.group, ...ref },
        members: body.members.map((member) => ({ ...member, groupId: ref.groupId })),
        activeSessions: body.activeSessions.map((row) => ({ ...row, groupId: ref.groupId }))
    };
}

/** A server that shows both rooms to the watcher and writes each presence it is asked for. */
function serveRooms(answer: (groupId: string, method: string) => Response | Promise<Response> | undefined): string[] {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        const groupId = String(url).includes('/groups/second') ? 'second' : 'selected';
        calls.push(`${method} ${groupId}`);
        const answered = await answer(groupId, method);
        if (answered) {
            return answered;
        }
        const body = inRoom({ ...room, groupId });
        if (method === 'GET') {
            return pointRead(body);
        }
        const request = decodePresenceRequest(init?.body);
        return Response.json({
            ...body,
            onlineMemberCount: 2,
            activeSessions: [...body.activeSessions, { ...initial.activeSessions[1], groupId, ...request }]
        });
    });
    return calls;
}

it('restores every room the page entered, not only the one it entered last', async () => {
    const test = fixture();
    test.enter(second, room);
    const calls = serveRooms(() => undefined);
    test.owner.onSocket('close');
    test.owner.onSocket('open');
    await test.owner.changeRoom(['second'], async () => {});
    expect([...calls].sort()).toEqual(['GET second', 'GET selected', 'PUT second', 'PUT selected']);
    expect(test.restores.map((event) => [event.roomRef.groupId, event.status]).sort())
        .toEqual([['second', 'restored'], ['selected', 'restored']]);
});

it('restores one room while another room cannot be read, and tells the application about both', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const test = fixture();
    test.enter(second, room);
    let available = false;
    serveRooms((groupId) => groupId === 'second' && !available ? new Response('unavailable', { status: 503 }) : undefined);
    test.owner.onSocket('close');
    test.owner.onSocket('open');
    await test.owner.changeRoom(['second'], async () => {});
    expect(test.restores.map((event) => [event.roomRef.groupId, event.status]).sort())
        .toEqual([['second', 'retrying'], ['selected', 'restored']]);
    expect(test.restores.find((event) => event.status === 'retrying')?.error).toMatchObject({ status: 503 });
    available = true;
    await test.timers.advance(1_000);
    await test.owner.changeRoom(['second'], async () => {});
    expect(test.restores.at(-1)).toMatchObject({ roomRef: second, status: 'restored' });
});

it.each([403, 404])('ends a room the server answers %s for, and never asks for it again', async (status) => {
    const test = fixture();
    test.enter(second, room);
    const calls = serveRooms((groupId) => groupId === 'second' ? new Response('gone', { status }) : undefined);
    for (let socket = 0; socket < 2; socket++) {
        test.owner.onSocket('close');
        test.owner.onSocket('open');
        await test.owner.changeRoom(['second'], async () => {});
    }
    expect(calls.filter((call) => call.endsWith('second'))).toEqual(['GET second']);
    expect(test.restores.filter((event) => event.roomRef.groupId === 'second').map((event) => event.status))
        .toEqual(['ended']);
    expect(test.entered).toEqual([room]);
});

it('does not return to a room that removed the member, even when the member is added there again', async () => {
    const test = fixture();
    test.enter(second, room);
    const calls = serveRooms(() => undefined);
    const removed = inRoom(second);
    test.observeRooms({ ...removed, members: removed.members.filter((member) => member.principalId !== 'watcher') });
    test.owner.onSocket('close');
    test.owner.onSocket('open');
    await test.owner.changeRoom(['second'], async () => {});
    expect([...calls].sort()).toEqual(['GET selected', 'PUT selected']);
});

it('restores a room entered over a socket that closed before the entry finished', async () => {
    const test = fixture();
    test.enter(room);
    const calls = serveRooms(() => undefined);
    await test.owner.changeRoom(['second'], async () => {
        test.owner.onSocket('close');
        test.owner.onSocket('open');
        test.enter(room, second);
    });
    await test.owner.changeRoom(['second'], async () => {});
    expect(calls).toContain('PUT second');
    expect(calls).toContain('PUT selected');
});

it('restores its rooms on the next connection after the server clock ran out in an outage', async () => {
    const test = fixture();
    test.enter(second, room);
    const calls = serveRooms(() => undefined);
    test.owner.onSocket('close');
    test.owner.onConnectionEnd({ kind: 'server-clock-ended', reason: 'Remote clock observation has expired.' });
    test.owner.onSocket('connected');
    await test.owner.changeRoom(['second'], async () => {});
    expect([...calls].sort()).toEqual(['GET second', 'GET selected', 'PUT second', 'PUT selected']);
});

it.each(['hidden before its clock ends', 'hidden after its clock ended', 'disconnected', 'replaced'] as const)(
    'stays out of its rooms on later connections once the page is %s',
    async (end) => {
        const test = fixture();
        test.enter(second, room);
        const calls = serveRooms(() => undefined);
        const clockEnd = { kind: 'server-clock-ended', reason: 'any' } as const;
        if (end === 'hidden before its clock ends') {
            test.owner.leaveEveryRoom();
            test.owner.onConnectionEnd(clockEnd);
        }
        else if (end === 'hidden after its clock ended') {
            test.owner.onConnectionEnd(clockEnd);
            test.owner.leaveEveryRoom();
        }
        else {
            test.owner.onConnectionEnd({ kind: end === 'replaced' ? 'connection-replaced' : 'disconnect' });
        }
        test.owner.onSocket('connected');
        test.owner.onSocket('close');
        test.owner.onSocket('open');
        await test.owner.changeRoom(['second'], async () => {});
        expect(calls).toEqual([]);
        expect(test.entered).toEqual([]);
    }
);

it('keeps a room whose repeated presence write is refused, and restores it over the next socket', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const test = fixture();
    let writes = 0;
    serveRooms((_groupId, method) => {
        if (method === 'PUT' && writes < 4) {
            writes++;
            return new Response('refused', { status: writes === 4 ? 403 : 503 });
        }
        return undefined;
    });
    test.owner.onSocket('close');
    test.owner.onSocket('open');
    await test.owner.changeRoom([], async () => {});
    expect(test.restores.map((event) => event.status)).toEqual(['failed']);
    expect(test.entered).toEqual([room]);
    // The refusal resolved the write: a departure on this socket has nothing left to confirm.
    await test.owner.changeRoom([], async () => {});
    test.owner.onSocket('close');
    test.owner.onSocket('open');
    await test.owner.changeRoom([], async () => {});
    expect(test.restores.map((event) => event.status)).toEqual(['failed', 'restored']);
});

it('does not hold a room change behind another room, nor that room behind the change', async () => {
    const test = fixture();
    test.enter(second, room);
    const slow = Promise.withResolvers<Response>();
    const change = Promise.withResolvers<void>();
    serveRooms((groupId, method) => groupId === 'second' && method === 'GET' ? slow.promise : undefined);
    test.owner.onSocket('close');
    test.owner.onSocket('open');
    let entered = false;
    const changing = test.owner.changeRoom(['third'], async () => {
        entered = true;
        await change.promise;
    });
    await vi.waitFor(() => expect(entered).toBe(true));
    slow.resolve(pointRead(inRoom(second)));
    await vi.waitFor(() => expect(test.restores.at(-1)).toMatchObject({ roomRef: second, status: 'restored' }));
    change.resolve();
    await changing;
});

it('waits for the restore of a room the change names', async () => {
    const test = fixture();
    test.enter(second, room);
    const slow = Promise.withResolvers<Response>();
    serveRooms((groupId, method) => groupId === 'second' && method === 'GET' ? slow.promise : undefined);
    test.owner.onSocket('close');
    test.owner.onSocket('open');
    let left = false;
    const leaving = test.owner.changeRoom(['second'], async () => {
        left = true;
    });
    await vi.waitFor(() => expect(test.restores).toMatchObject([{ roomRef: room, status: 'restored' }]));
    expect(left).toBe(false);
    slow.resolve(pointRead(inRoom(second)));
    await leaving;
    expect(test.restores.at(-1)).toMatchObject({ roomRef: second, status: 'restored' });
});

it('restores each room once while the page observes the others still absent', async () => {
    const test = fixture({ leaseMs: 8_000, renewalIntervalMs: 1_000, requestTimeoutMs: 2_000, retryMs: 500 });
    test.enter(second, room);
    const slow = Promise.withResolvers<void>();
    const calls = serveRooms((groupId, method) =>
        method === 'GET'
            ? slow.promise.then(() => pointRead(inRoom(groupId === 'second' ? second : room)))
            : undefined
    );
    test.owner.onSocket('close');
    test.owner.onSocket('open');
    test.observe(inRoom(second), inRoom(room));
    slow.resolve();
    await test.owner.changeRoom(['second'], async () => {});
    await test.owner.changeRoom(['second'], async () => {});
    expect([...calls].sort()).toEqual(['GET second', 'GET selected', 'PUT second', 'PUT selected']);
    expect(test.restores.map((event) => event.status)).toEqual(['restored', 'restored']);
});

it('spaces out the attempts for a room that keeps failing while the page keeps observing it absent', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const test = fixture({ leaseMs: 8_000, renewalIntervalMs: 1_000, requestTimeoutMs: 2_000, retryMs: 500 });
    const calls = serveRooms((_groupId, method) => method === 'PUT' ? new Response('refused', { status: 403 }) : undefined);
    test.owner.onSocket('close');
    test.owner.onSocket('open');
    await test.owner.changeRoom([], async () => {});
    for (let emission = 0; emission < 4; emission++) {
        test.observe(snapshot);
        await test.owner.changeRoom([], async () => {});
    }
    expect(calls.filter((call) => call.startsWith('PUT'))).toHaveLength(1);
    await test.timers.advance(1_000);
    test.observe(snapshot);
    await test.owner.changeRoom([], async () => {});
    expect(calls.filter((call) => call.startsWith('PUT'))).toHaveLength(2);
});

async function flushReads(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 20));
}

async function settleReads(test: ReturnType<typeof fixture>): Promise<void> {
    await flushReads();
    await test.owner.changeRoom([], async () => {});
}

async function passSeconds(test: ReturnType<typeof fixture>, seconds: number): Promise<void> {
    for (let second = 0; second < seconds; second++) {
        await test.timers.advance(1_000);
        await settleReads(test);
    }
}

it.each([
    { name: 'an answer it cannot read', answer: () => new Response('{}'), reads: 4 },
    { name: 'a request the server calls invalid', answer: () => new Response('invalid', { status: 400 }), reads: 4 },
    { name: 'a rejected session', answer: () => new Response('signed out', { status: 401 }), reads: 1 }
])('checks a room $reads times in all after $name, keeps the room and tells nothing', async ({ answer, reads }) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const test = fixture();
    const calls = serveRooms(answer);
    test.owner.onSocket('open');
    test.owner.observeAccessNotice(room);
    await settleReads(test);
    await passSeconds(test, 60);
    expect(calls).toEqual(Array.from({ length: reads }, () => 'GET selected'));
    expect(test.entered).toEqual([room]);
    expect(test.restores).toEqual([]);
});

it('checks a room as often after an answer it cannot read when the server failed first', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const test = fixture({ leaseMs: 8_000, renewalIntervalMs: 1_000, requestTimeoutMs: 2_000, retryMs: 500 });
    const failures = [503, 503, 503];
    const calls = serveRooms(() => {
        const status = failures.pop();
        return status === undefined ? new Response('{}') : new Response('unavailable', { status });
    });
    test.owner.onSocket('open');
    test.owner.observeAccessNotice(room);
    await settleReads(test);
    await passSeconds(test, 120);
    expect(calls).toHaveLength(3 + 4);
});

it.each([
    { failed: 'access check', start: (test: ReturnType<typeof fixture>) => test.owner.observeAccessNotice(room) },
    { failed: 'presence restore', start: (test: ReturnType<typeof fixture>) => test.owner.onSocket('close') }
])('says that the $failed failed', async ({ failed, start }) => {
    const warnings: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((message) => void warnings.push(message));
    const test = fixture({ leaseMs: 8_000, renewalIntervalMs: 1_000, requestTimeoutMs: 2_000, retryMs: 500 });
    serveRooms(() => new Response('unavailable', { status: 503 }));
    test.owner.onSocket('open');
    start(test);
    test.owner.onSocket('open');
    await flushReads();
    expect(warnings).toEqual([`Room ${failed} failed`]);
});

it('does not ask a failing server sooner for a burst of notices', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const test = fixture({ leaseMs: 8_000, renewalIntervalMs: 1_000, requestTimeoutMs: 2_000, retryMs: 500 });
    const calls = serveRooms(() => new Response('unavailable', { status: 503 }));
    test.owner.onSocket('open');
    for (const reads of [1, 2, 2, 3, 3, 3, 3, 4]) {
        test.owner.observeAccessNotice(room);
        await settleReads(test);
        test.owner.observeAccessNotice(room);
        await settleReads(test);
        expect(calls).toHaveLength(reads);
        await test.timers.advance(1_000);
    }
});

it('returns to a room it observes itself absent from while a check there runs', async () => {
    const test = fixture();
    const read = Promise.withResolvers<Response>();
    const answers = [read.promise];
    const calls = serveRooms(() => answers.pop());
    test.owner.onSocket('open');
    test.owner.observeAccessNotice(room);
    await vi.waitFor(() => expect(calls).toEqual(['GET selected']));
    test.observe(snapshot);
    read.resolve(pointRead(snapshot));
    await settleReads(test);
    await settleReads(test);
    expect(calls).toEqual(['GET selected', 'GET selected', 'PUT selected']);
    expect(test.restores.map((event) => event.status)).toEqual(['restored']);
});

it('returns to such a room, too, while a check there waits for its retry', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const test = fixture({ leaseMs: 8_000, renewalIntervalMs: 1_000, requestTimeoutMs: 2_000, retryMs: 500 });
    const answers = [new Response('unavailable', { status: 503 })];
    const calls = serveRooms(() => answers.pop());
    test.owner.onSocket('open');
    test.owner.observeAccessNotice(room);
    await settleReads(test);
    test.observe(snapshot);
    await passSeconds(test, 1);
    expect(calls).toEqual(['GET selected', 'GET selected', 'PUT selected']);
    expect(test.restores.map((event) => event.status)).toEqual(['restored']);
});

it('still returns to a room whose failed return met a notice on the way', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const test = fixture({ leaseMs: 8_000, renewalIntervalMs: 1_000, requestTimeoutMs: 2_000, retryMs: 500 });
    const read = Promise.withResolvers<Response>();
    const answers = [read.promise];
    const calls = serveRooms(() => answers.pop());
    test.owner.onSocket('close');
    test.owner.onSocket('open');
    await vi.waitFor(() => expect(calls).toEqual(['GET selected']));
    test.owner.observeAccessNotice(room);
    read.resolve(new Response('unavailable', { status: 503 }));
    await settleReads(test);
    await passSeconds(test, 1);
    expect(test.restores.map((event) => event.status)).toEqual(['retrying', 'restored']);
});

it.each([
    { name: 'leaves the room', change: (test: ReturnType<typeof fixture>) => test.select(undefined), entered: [], late: [], reads: 1 },
    { name: 'enters the room again', change: (test: ReturnType<typeof fixture>) => test.select({ ...room }), entered: [room], late: [], reads: 1 },
    { name: 'leaves the room as it is', change: () => {}, entered: [], late: ['ended'], reads: 2 }
])('waits to tell of a refused check until a change ends that $name', async ({ change, entered, late, reads }) => {
    const test = fixture();
    const read = Promise.withResolvers<Response>();
    const answers = [new Response('gone', { status: 403 }), read.promise];
    const calls = serveRooms(() => answers.pop());
    test.owner.onSocket('open');
    test.owner.observeAccessNotice(room);
    await vi.waitFor(() => expect(calls).toEqual(['GET selected']));
    await test.owner.changeRoom([], async () => {
        read.resolve(new Response('gone', { status: 403 }));
        await flushReads();
        expect(test.restores).toEqual([]);
        expect(test.entered).toEqual([room]);
        change(test);
    });
    await flushReads();
    expect(test.restores.map((event) => event.status)).toEqual(late);
    expect(test.entered).toEqual(entered);
    expect(calls).toHaveLength(reads);
});
