import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { refreshStateHeartbeat } from '@shared-web/browser/session/refresh-state-heartbeat.ts';
import type { ClientInfo } from '@shared/api/api-config.ts';
import type { ClientSnapshot } from '@shared/api/client-types.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { CommandCancelledError } from '@shared/cache/Command.ts';

import { RFC_7517_PUBLICATION_KEY } from '../../shared/api/group-presence/group-presence-publication-key-fixtures.ts';
import {
    createActiveGroupPresenceSessionFixture,
    createClientSnapshotFixture,
    createGroupSnapshotFixture
} from '../authoritative-group-fixtures.ts';

interface FetchCall {
    readonly url: string;
    readonly physicalUrl: string;
    readonly method: string;
    readonly headers: Record<string, string>;
    readonly body?: object;
}

const clientData: ClientInfo = {
    clientId: 'principal-1',
    sessionId: 'session-1',
    isOnline: true
};

describe('state heartbeat HTTP workflow', () => {
    beforeEach(installEmptyLocalStorage);

    afterEach(() => {
        configureApiClient({ apiBaseUrl: '' });
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('renews an invited guest only in its admitted room using the WS-managed client session', async () => {
        const guestRoom = groupSnapshot('group-1').group;
        const client = clientSnapshot(clientData.clientId);
        const calls: FetchCall[] = [];
        stubFetch(calls, ({ url }) =>
            url.includes('/groups/group-1/sessions/')
                ? jsonResponse(groupSnapshot('group-1'))
                : new Response('', { status: 403 }));
        const result = await refreshStateHeartbeat(clientData, [groupSnapshot('group-1'), groupSnapshot('group-2')], {
            authSession: {
                guestRoom,
                clientId: clientData.clientId,
                sessionId: clientData.sessionId,
                accessToken: 'guest',
                username: 'Pickle',
                expiresAtEpochMs: 999
            },
            heartbeatAtEpochMs: 100,
            isClientRenewalDue: true,
            publicationKey: null,
            generationId: 'generation-1',
            clientSnapshot: client,
            wsConnectionGenerationId: 'ws'
        });
        expect(result.groups.map((row) => row.group.groupId)).toEqual(['group-1']);
        expect(result.client).toEqual(client);
    });

    it('renews a guest\'s room without waiting for the read of the guest\'s own snapshot', async () => {
        const guestRoom = groupSnapshot('group-1').group;
        const paths: string[] = [];
        const read = Promise.withResolvers<Response>();
        vi.stubGlobal('fetch', async (input: string | URL) => {
            const { pathname } = new URL(String(input), 'http://test');
            paths.push(pathname);
            return pathname.includes('/groups/') ? jsonResponse(groupSnapshot('group-1')) : await read.promise;
        });
        const refreshed = refreshStateHeartbeat(clientData, [groupSnapshot('group-1')], {
            authSession: {
                guestRoom,
                clientId: clientData.clientId,
                sessionId: clientData.sessionId,
                accessToken: 'guest',
                username: 'Pickle',
                expiresAtEpochMs: 999
            },
            heartbeatAtEpochMs: 100,
            isClientRenewalDue: true,
            publicationKey: null,
            generationId: 'generation-1',
            clientSnapshot: undefined,
            wsConnectionGenerationId: 'ws'
        });

        await vi.waitFor(() => expect(paths).toHaveLength(2));
        read.resolve(Response.json(clientSnapshot(clientData.clientId), {
            headers: { 'cache-control': 'no-store', 'rallar-state-source': 'durable', 'rallar-state-revision': '1' }
        }));

        const { client, groups } = await refreshed;
        expect(client?.principal.principalId).toBe(clientData.clientId);
        expect(groups.map((row) => row.group.groupId)).toEqual(['group-1']);
    });

    it('heartbeats the client, then each joined room under the generation its snapshot holds', async () => {
        const calls: FetchCall[] = [];
        stubFetch(calls, ({ url }) =>
            url.includes('/clients/principal-1/')
                ? jsonResponse(clientSnapshot('principal-1'))
                : jsonResponse(groupSnapshot(url.includes('/groups/group-1/') ? 'group-1' : 'group-2')));

        const result = await refreshStateHeartbeat(
            clientData,
            [groupSnapshotWithActiveSession('group-1', 'accepted-group-generation'), groupSnapshot('group-2')],
            {
                heartbeatAtEpochMs: 1_000,
                isClientRenewalDue: true,
                publicationKey: null,
                generationId: 'generation-1',
                wsConnectionGenerationId: undefined,
                clientSnapshot: undefined
            }
        );

        expect(result.client?.principal.principalId).toBe('principal-1');
        expect(result.groups.map((group) => group.group.groupId)).toEqual(['group-1', 'group-2']);
        expect(result.heartbeatAtEpochMs).toBe(1_000);
        expect(result.expiresAtEpochMs).toBe(121_000);
        expect(calls.map((call) => call.body)).toEqual([
            expect.objectContaining({ generationId: 'generation-1' }),
            expect.objectContaining({ generationId: 'accepted-group-generation' }),
            expect.objectContaining({ generationId: 'generation-1' })
        ]);
        expect(calls.every((call) => !hasRequestId(call.body))).toBe(true);
    });

    it.each([
        ['the server\'s own answer for a missing room session', 400, 'group-mutation-rejected'],
        ['a not-found answer', 404, 'not-found']
    ])('renews the other room on %s', async (_case, status, code) => {
        const calls: FetchCall[] = [];
        stubFetch(calls, ({ url }) => {
            if (url.includes('/clients/principal-1/')) {
                return jsonResponse(clientSnapshot('principal-1'));
            }
            return url.includes('/groups/group-1/')
                ? jsonResponse(groupSnapshot('group-1'))
                : failureResponse(status, code, 'Group presence session not found: session-1');
        });

        const refreshed = await refreshStateHeartbeat(clientData, [groupSnapshot('group-2'), groupSnapshot('group-1')], {
            heartbeatAtEpochMs: 1_000,
            isClientRenewalDue: true,
            publicationKey: null,
            generationId: 'generation-1',
            wsConnectionGenerationId: undefined,
            clientSnapshot: undefined
        });

        expect(refreshed.groups.map((snapshot) => snapshot.group.groupId)).toEqual(['group-1']);
        expect(calls.filter((call) => call.url.includes('/groups/group-1/'))).toHaveLength(1);
        expect(refreshed.refusals).toEqual([{
            observed: expect.objectContaining({ group: expect.objectContaining({ groupId: 'group-2' }) }),
            error: expect.objectContaining({ status })
        }]);
        expect(refreshed.retryableFailure).toBeUndefined();
    });

    it.each([
        ['the page\'s key', RFC_7517_PUBLICATION_KEY],
        ['null for a keyless page', null]
    ])('registers %s on each group heartbeat and none on the client heartbeat', async (_case, publicationKey) => {
        const calls: FetchCall[] = [];
        stubFetch(calls, ({ url }) =>
            url.includes('/clients/principal-1/')
                ? jsonResponse(clientSnapshot('principal-1'))
                : jsonResponse(groupSnapshot(url.includes('/groups/group-1/') ? 'group-1' : 'group-2')));

        await refreshStateHeartbeat(clientData, [groupSnapshot('group-1'), groupSnapshot('group-2')], {
            heartbeatAtEpochMs: Date.now(),
            isClientRenewalDue: true,
            generationId: 'generation-1',
            wsConnectionGenerationId: undefined,
            clientSnapshot: undefined,
            publicationKey
        });

        const groupBodies = calls.filter((call) => call.url.includes('/groups/')).map((call) => call.body);
        expect(groupBodies).toEqual([
            expect.objectContaining({ publicationKey }),
            expect.objectContaining({ publicationKey })
        ]);
        expect(calls.find((call) => call.url.includes('/clients/'))?.body).not.toHaveProperty('publicationKey');
    });

    it.each([
        ['the server\'s own answer for a missing session', 400, 'client-mutation-rejected'],
        ['a not-found answer', 404, 'not-found']
    ])('fails on %s and connects no client session itself', async (_case, status, code) => {
        const calls: FetchCall[] = [];
        stubFetch(calls, () => failureResponse(status, code, 'Client session not found: session-1'));

        await expect(refreshStateHeartbeat(clientData, [groupSnapshot('group-1')], {
            heartbeatAtEpochMs: 1_000,
            isClientRenewalDue: true,
            publicationKey: null,
            generationId: 'generation-1',
            wsConnectionGenerationId: 'ws-generation-open',
            clientSnapshot: undefined
        })).rejects.toMatchObject({ status });

        // Only the socket's own connect restores the row; a connect from here could name an older connection.
        expect(calls.map((call) => call.method)).toEqual(['POST']);
        expect(calls[0].body).toMatchObject({ generationId: 'ws-generation-open' });
    });

    it('reuses distinct client and group request IDs across retries', async () => {
        const calls: FetchCall[] = [];
        let clientAttempts = 0;
        let groupAttempts = 0;
        stubFetch(calls, ({ url, method }) => {
            if (method === 'POST' && url.includes('/clients/principal-1/')) {
                clientAttempts += 1;
                return clientAttempts === 1
                    ? new Response('transient client failure', { status: 503 })
                    : jsonResponse(clientSnapshot('principal-1'));
            }
            if (method === 'POST' && url.includes('/groups/group-1/')) {
                groupAttempts += 1;
                return groupAttempts === 1
                    ? new Response('transient group failure', { status: 503 })
                    : jsonResponse(groupSnapshot('group-1'));
            }
            return notFoundResponse();
        });

        await refreshStateHeartbeat(clientData, [groupSnapshot('group-1')], {
            heartbeatAtEpochMs: Date.now(),
            isClientRenewalDue: true,
            publicationKey: null,
            generationId: 'generation-1',
            wsConnectionGenerationId: undefined,
            clientSnapshot: undefined,
            policies: { command: { maxAttempts: 2 } }
        });

        const clientRequestIds = requestIdsFor(calls, '/clients/principal-1/');
        const groupRequestIds = requestIdsFor(calls, '/groups/group-1/');
        expect(clientRequestIds).toHaveLength(2);
        expect(groupRequestIds).toHaveLength(2);
        expect(new Set(clientRequestIds).size).toBe(1);
        expect(new Set(groupRequestIds).size).toBe(1);
        expect(groupRequestIds[0]).not.toBe(clientRequestIds[0]);
    });

    it('rejects when its caller aborts it during a room heartbeat', async () => {
        const calls: FetchCall[] = [];
        const abort = new AbortController();
        stubFetch(calls, ({ url }) => {
            if (url.includes('/clients/principal-1/')) {
                return jsonResponse(clientSnapshot('principal-1'));
            }
            abort.abort();
            return new Promise<Response>(() => {});
        });

        await expect(refreshStateHeartbeat(clientData, [groupSnapshot('group-1')], {
            heartbeatAtEpochMs: 1_000,
            isClientRenewalDue: true,
            publicationKey: null,
            generationId: 'generation-1',
            wsConnectionGenerationId: undefined,
            clientSnapshot: undefined,
            policies: { command: { signal: abort.signal } }
        })).rejects.toBeInstanceOf(CommandCancelledError);
    });

    it('forwards the provided auth session', async () => {
        const calls: FetchCall[] = [];
        stubFetch(calls, () => jsonResponse(clientSnapshot('principal-1')));

        await refreshStateHeartbeat(clientData, [], {
            heartbeatAtEpochMs: Date.now(),
            isClientRenewalDue: true,
            publicationKey: null,
            generationId: 'generation-1',
            wsConnectionGenerationId: undefined,
            clientSnapshot: undefined,
            authSession: {
                clientId: 'principal-1',
                username: 'alice',
                sessionId: 'session-1',
                accessToken: 'token-1',
                expiresAtEpochMs: Date.now() + 60_000
            }
        });

        expect(calls).toHaveLength(1);
        expect(calls[0].headers.authorization).toBe('Bearer token-1');
        expect(calls[0].headers['x-client-id']).toBe('principal-1');
    });
});

function stubFetch(
    calls: FetchCall[],
    respond: (call: FetchCall) => Response | Promise<Response>
): void {
    vi.stubGlobal(
        'fetch',
        vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
            const physicalUrl = String(input);
            const call = {
                url: physicalUrl.replace(/\/requests\/[A-Za-z0-9_-]+$/u, ''),
                physicalUrl,
                method: init?.method ?? 'GET',
                headers: Object.fromEntries(new Headers(init?.headers).entries()),
                body: init?.body ? JSON.parse(String(init.body)) : undefined
            };
            calls.push(call);
            return respond(call);
        })
    );
}

function jsonResponse(body: object): Response {
    return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' }
    });
}

function failureResponse(status: number, code: string, message: string): Response {
    return new Response(JSON.stringify({ code, message }), {
        status,
        headers: { 'content-type': 'application/json' }
    });
}

function notFoundResponse(): Response {
    return new Response('not found', { status: 404 });
}

function clientSnapshot(principalId: string, applicationId = 'rallar-server'): ClientSnapshot {
    return createClientSnapshotFixture({
        applicationId,
        workspaceId: 'default',
        principalId
    });
}

function groupSnapshot(groupId: string, applicationId = 'rallar-server'): GroupSnapshot {
    return createGroupSnapshotFixture({
        applicationId,
        workspaceId: 'default',
        groupId,
        sessionIds: []
    });
}

function groupSnapshotWithActiveSession(groupId: string, generationId: string): GroupSnapshot {
    const snapshot = groupSnapshot(groupId);
    return {
        ...snapshot,
        activeSessions: [{
            ...createActiveGroupPresenceSessionFixture({
                applicationId: snapshot.group.applicationId,
                workspaceId: snapshot.group.workspaceId,
                groupId,
                principalId: 'principal-1',
                sessionId: 'session-1'
            }),
            generationId,
            expiresAtEpochMs: 121_000
        }],
        onlineMemberCount: 1
    };
}

function requestIdsFor(calls: readonly FetchCall[], path: string): Array<string | undefined> {
    return calls
        .filter((call) => call.method === 'POST' && call.physicalUrl.includes(path))
        .map((call) => readMutationRequestId(call.physicalUrl));
}

function readMutationRequestId(url: string): string | undefined {
    return url.match(/\/requests\/([A-Za-z0-9_-]+)$/u)?.[1];
}

function hasRequestId(body: object | undefined): boolean {
    return body !== undefined && 'requestId' in body;
}

function installEmptyLocalStorage(): void {
    vi.stubGlobal('localStorage', {
        getItem: vi.fn(() => null),
        setItem: vi.fn(),
        removeItem: vi.fn()
    });
}
