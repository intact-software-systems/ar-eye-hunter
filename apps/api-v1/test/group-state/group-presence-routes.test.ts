import { decodeApiMutationFailure, type ApiMutationFailureJsonObject } from '@shared/api/mutation/api-mutation-failure.ts';
import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { GroupMutationReceipt } from '@shared-server/rallar-system/group-state/mutation/group-mutation-contracts.ts';
import { GroupPolicyDeniedError } from '@shared-server/rallar-system/group-state/policy/group-policy-result.ts';
import type { InactiveGroupPresenceResult } from '@shared-server/rallar-system/group-state/presence/group-presence-service.ts';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import type { AuthenticatedGroupMutationEnqueue } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-contracts.ts';

import type { WriteGroupAppInbox } from '../../src/group-state/group-state-route-contracts.ts';
import { toGroupStateCommand } from '../../src/group-state/to-group-state-command.ts';
import { toGroupStateResponse } from '../../src/group-state/to-group-state-response.ts';

import {
    createGroupStateRouteAuthSession,
    createGroupStateRouteSnapshot,
    createGroupStateRouteTestRuntime,
    createLiveGroupStateRouteAuthSession,
    createOwnerGroupStateRouteSnapshot,
    createRejectingGroupStateRouteTestRuntime,
    GROUP_ROUTE_TRACE_ID,
    TEST_GROUP_SCOPE
} from './group-state-route-test-runtime.ts';

const API_BASE = '/api/state/apps/app-1/workspaces/workspace-1/groups/room-1/sessions/alice-session';
const AUTHENTICATED_HEADERS = {
    authorization: 'Bearer token',
    'content-type': 'application/json'
} as const;
const PRESENCE_CONNECT_ROUTE = { path: API_BASE, method: 'PUT' } as const;
const PRESENCE_HEARTBEAT_ROUTE = { path: `${API_BASE}/heartbeat`, method: 'POST' } as const;
const PRESENCE_DISCONNECT_ROUTE = { path: `${API_BASE}/disconnect`, method: 'POST' } as const;
const PRESENCE_DRAIN_ROUTE = { path: `${API_BASE}/drain`, method: 'POST' } as const;
const EXPECTED_PRESENCE_COMMANDS = [
    {
        type: AppInboxType.GROUP_PRESENCE_CONNECT,
        topicId: AppInboxType.GROUP_PRESENCE_CONNECT,
        resourceId: 'group-route-connect-request',
        contextId: 'application=app-1:workspace=workspace-1:group=room-1:caller=alice',
        senderId: 'alice',
        traceId: GROUP_ROUTE_TRACE_ID,
        data: {
            scope: { applicationId: 'app-1', workspaceId: 'workspace-1' },
            groupId: 'room-1',
            sessionId: 'alice-session',
            request: {
                generationId: 'generation-connect',
                connectionGenerationId: 'ws-generation-connect',
                publicationKey: null,
                principalId: 'alice',
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                connectedAtEpochMs: 1,
                lastHeartbeatAtEpochMs: 1,
                expiresAtEpochMs: 2,
                requestId: 'group-route-connect-request'
            }
        }
    },
    {
        type: AppInboxType.GROUP_PRESENCE_HEARTBEAT,
        topicId: AppInboxType.GROUP_PRESENCE_HEARTBEAT,
        resourceId: 'group-route-heartbeat-request',
        contextId: 'application=app-1:workspace=workspace-1:group=room-1:caller=alice',
        senderId: 'alice',
        traceId: GROUP_ROUTE_TRACE_ID,
        data: {
            scope: { applicationId: 'app-1', workspaceId: 'workspace-1' },
            groupId: 'room-1',
            sessionId: 'alice-session',
            request: {
                generationId: 'generation-heartbeat',
                publicationKey: null,
                principalId: 'alice',
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                lastHeartbeatAtEpochMs: 2,
                expiresAtEpochMs: 3,
                requestId: 'group-route-heartbeat-request'
            }
        }
    },
    {
        type: AppInboxType.GROUP_PRESENCE_DISCONNECT,
        topicId: AppInboxType.GROUP_PRESENCE_DISCONNECT,
        resourceId: 'group-route-disconnect-request',
        contextId: 'application=app-1:workspace=workspace-1:group=room-1:caller=alice',
        senderId: 'alice',
        traceId: GROUP_ROUTE_TRACE_ID,
        data: {
            scope: { applicationId: 'app-1', workspaceId: 'workspace-1' },
            groupId: 'room-1',
            sessionId: 'alice-session',
            request: {
                generationId: 'generation-disconnect',
                principalId: 'alice',
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                lastHeartbeatAtEpochMs: 3,
                disconnectedAtEpochMs: 4,
                expiresAtEpochMs: 5,
                requestId: 'group-route-disconnect-request'
            }
        }
    },
    {
        type: AppInboxType.GROUP_PRESENCE_DRAIN,
        topicId: AppInboxType.GROUP_PRESENCE_DRAIN,
        resourceId: 'group-route-drain-request',
        contextId: 'application=app-1:workspace=workspace-1:group=room-1:caller=alice',
        senderId: 'alice',
        traceId: GROUP_ROUTE_TRACE_ID,
        data: {
            scope: { applicationId: 'app-1', workspaceId: 'workspace-1' },
            groupId: 'room-1',
            sessionId: 'alice-session',
            request: {
                generationId: 'generation-drain',
                principalId: 'alice',
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                requestId: 'group-route-drain-request'
            }
        }
    }
] satisfies readonly AuthenticatedGroupMutationEnqueue[];

test('group presence commands retain validation and authenticated envelopes', () => {
    const authSession = createGroupStateRouteAuthSession('alice');
    const commandBase = {
        authSession,
        scope: TEST_GROUP_SCOPE,
        traceId: GROUP_ROUTE_TRACE_ID,
        groupId: 'room-1',
        sessionId: 'alice-session'
    } as const;
    const forgedActor = {
        principalId: 'forged-principal',
        actorPrincipalId: 'forged-actor',
        actorSessionId: 'forged-session'
    };
    const commands = [
        toGroupStateCommand({
            operation: 'connect-group-presence',
            ...commandBase,
            request: {
                generationId: 'generation-connect',
                connectionGenerationId: 'ws-generation-connect',
                publicationKey: null,
                ...forgedActor,
                connectedAtEpochMs: 1,
                lastHeartbeatAtEpochMs: 1,
                expiresAtEpochMs: 2,
                requestId: 'group-route-connect-request'
            }
        }),
        toGroupStateCommand({
            operation: 'heartbeat-group-presence',
            ...commandBase,
            request: {
                generationId: 'generation-heartbeat',
                publicationKey: null,
                ...forgedActor,
                lastHeartbeatAtEpochMs: 2,
                expiresAtEpochMs: 3,
                requestId: 'group-route-heartbeat-request'
            }
        }),
        toGroupStateCommand({
            operation: 'disconnect-group-presence',
            ...commandBase,
            request: {
                generationId: 'generation-disconnect',
                ...forgedActor,
                lastHeartbeatAtEpochMs: 3,
                disconnectedAtEpochMs: 4,
                expiresAtEpochMs: 5,
                requestId: 'group-route-disconnect-request'
            }
        }),
        toGroupStateCommand({
            operation: 'drain-group-presence',
            ...commandBase,
            request: {
                generationId: 'generation-drain',
                ...forgedActor,
                requestId: 'group-route-drain-request'
            }
        })
    ];

    assert.deepEqual(commands, EXPECTED_PRESENCE_COMMANDS);
});

test('group presence response retains the current snapshot', async () => {
    const snapshot = createGroupStateRouteSnapshot('room-1');
    let currentSnapshotReads = 0;
    const service = createPresenceResponseService(snapshot, () => {
        currentSnapshotReads += 1;
    });
    const ref = { ...TEST_GROUP_SCOPE, groupId: 'room-1' };
    const accepted = await toGroupStateResponse({
        kind: 'presence',
        principalId: 'alice',
        receipt: {
            commandId: 'presence-command',
            requestId: 'presence-request',
            commandHash: 'presence-hash',
            aggregateRef: ref,
            outcome: 'applied',
            attemptCount: 1,
            acceptedStorageRevision: 1,
            snapshotVersion: 1,
            causalRevision: { groupRevision: 1, presenceRevision: 1 },
            eventId: null,
            outboxIds: [],
            joinCode: null,
            joinCodeExpiresAtEpochMs: null,
            subscriptionOutcome: null,
            rejection: null
        },
        ref,
        service
    });

    assert.strictEqual(accepted, snapshot);
    assert.deepEqual(accepted, snapshot);
    assert.equal(currentSnapshotReads, 1);
});

test('group presence response rejects before reading its current snapshot', async () => {
    const snapshot = createGroupStateRouteSnapshot('room-1');
    let currentSnapshotReads = 0;
    const service = createPresenceResponseService(snapshot, () => {
        currentSnapshotReads += 1;
    });
    const ref = { ...TEST_GROUP_SCOPE, groupId: 'room-1' };

    await assert.rejects(
        () =>
            toGroupStateResponse({
                kind: 'presence',
                principalId: 'alice',
                receipt: {
                    commandId: 'rejected-command',
                    requestId: 'rejected-request',
                    commandHash: 'rejected-hash',
                    aggregateRef: ref,
                    outcome: 'rejected',
                    attemptCount: 1,
                    acceptedStorageRevision: null,
                    snapshotVersion: 1,
                    causalRevision: { groupRevision: 1, presenceRevision: 1 },
                    eventId: null,
                    outboxIds: [],
                    joinCode: null,
                    joinCodeExpiresAtEpochMs: null,
                    subscriptionOutcome: null,
                    rejection: 'Presence rejected by current authority'
                },
                ref,
                service
            }),
        { message: 'Presence rejected by current authority' }
    );
    assert.equal(currentSnapshotReads, 0);
});

test(
    'group presence routes retain every AppInbox envelope and post-receipt snapshot read',
    async () => {
        const enqueued: AuthenticatedGroupMutationEnqueue[] = [];
        let currentSnapshotReads = 0;
        const snapshot = createGroupStateRouteSnapshot('room-1');
        const runtime = createGroupStateRouteTestRuntime({
            groupService: {
                readCurrentSnapshot: () => {
                    currentSnapshotReads += 1;
                    return Promise.resolve(snapshot);
                }
            },
            writeGroupAppInbox: capturePresenceReceipt(enqueued)
        });

        const responses = [
            await requestPresenceMutation(runtime.app, PRESENCE_CONNECT_ROUTE, {
                generationId: 'generation-connect',
                connectionGenerationId: 'ws-generation-connect',
                publicationKey: null,
                principalId: 'forged-principal',
                actorPrincipalId: 'forged-actor',
                actorSessionId: 'forged-session',
                connectedAtEpochMs: 1,
                lastHeartbeatAtEpochMs: 1,
                expiresAtEpochMs: 2,
                requestId: 'group-route-connect-request'
            }),
            await requestPresenceMutation(runtime.app, PRESENCE_HEARTBEAT_ROUTE, {
                generationId: 'generation-heartbeat',
                publicationKey: null,
                principalId: 'forged-principal',
                actorPrincipalId: 'forged-actor',
                actorSessionId: 'forged-session',
                lastHeartbeatAtEpochMs: 2,
                expiresAtEpochMs: 3,
                requestId: 'group-route-heartbeat-request'
            }),
            await requestPresenceMutation(runtime.app, PRESENCE_DISCONNECT_ROUTE, {
                generationId: 'generation-disconnect',
                principalId: 'forged-principal',
                actorPrincipalId: 'forged-actor',
                actorSessionId: 'forged-session',
                lastHeartbeatAtEpochMs: 3,
                disconnectedAtEpochMs: 4,
                expiresAtEpochMs: 5,
                requestId: 'group-route-disconnect-request'
            }),
            await requestPresenceMutation(runtime.app, PRESENCE_DRAIN_ROUTE, {
                generationId: 'generation-drain',
                principalId: 'forged-principal',
                actorPrincipalId: 'forged-actor',
                actorSessionId: 'forged-session',
                requestId: 'group-route-drain-request'
            })
        ];

        for (const response of responses) {
            assert.equal(response.status, 200);
            assert.deepEqual(await response.json(), snapshot);
        }
        assert.equal(currentSnapshotReads, 4);
        assert.deepEqual(enqueued, EXPECTED_PRESENCE_COMMANDS);
    }
);

test('a presence connect that names no WebSocket connection generation is rejected before it is enqueued', async () => {
    const enqueued: AuthenticatedGroupMutationEnqueue[] = [];
    const runtime = createGroupStateRouteTestRuntime({ writeGroupAppInbox: capturePresenceReceipt(enqueued) });

    const response = await requestPresenceMutation(runtime.app, PRESENCE_CONNECT_ROUTE, {
        generationId: 'generation-connect',
        publicationKey: null,
        principalId: 'alice',
        requestId: 'group-route-connect-without-connection-generation'
    });

    assert.equal(response.status, 400);
    assert.match(
        decodeApiMutationFailure(await response.json())?.message ?? '',
        /connectionGenerationId must be a non-empty string/
    );
    assert.equal(enqueued.length, 0);
});

test('a presence body without a public publication key is rejected before it is enqueued', async () => {
    const enqueued: AuthenticatedGroupMutationEnqueue[] = [];
    const runtime = createGroupStateRouteTestRuntime({ writeGroupAppInbox: capturePresenceReceipt(enqueued) });
    const privateKey = {
        keyId: 'cn-I_WNMClehiVp51i_0VpOENW1upEerA8sEam5hn-s',
        publicJwk: {
            kty: 'EC',
            crv: 'P-256',
            x: 'MKBCTNIcKUSDii11ySs3526iDZ8AiTo7Tu6KPAqv7D4',
            y: '4Etl6SRW2YiLUrN5vfvVHuhp7x8PxltmWWlbbM4IFyM',
            d: '870MB6gfuTJ4HtUnUvYMyJpr5eUZNP4Bk43bVdj3eAE'
        }
    };
    const connect = {
        generationId: 'generation-connect',
        connectionGenerationId: 'ws-generation-connect',
        principalId: 'alice',
        requestId: 'group-route-connect-without-key'
    };

    const responses = [
        await requestPresenceMutation(runtime.app, PRESENCE_CONNECT_ROUTE, connect),
        await requestPresenceMutation(runtime.app, PRESENCE_CONNECT_ROUTE, { ...connect, publicationKey: privateKey }),
        await requestPresenceMutation(runtime.app, PRESENCE_HEARTBEAT_ROUTE, {
            generationId: 'generation-heartbeat',
            requestId: 'group-route-heartbeat-without-key'
        })
    ];

    const messages = await Promise.all(responses.map(async (response) => {
        assert.equal(response.status, 400);
        return decodeApiMutationFailure(await response.json())?.message ?? '';
    }));
    assert.match(messages[0], /publicationKey is invalid: \$: publicationKey is required/);
    assert.match(messages[1], /publicationKey is invalid: \$\.publicJwk\.d/);
    assert.match(messages[2], /publicationKey is invalid: \$: publicationKey is required/);
    assert.equal(enqueued.length, 0);
});

test('a presence heartbeat whose client aborts mid-body answers a typed client status, not 500', async () => {
    const enqueued: AuthenticatedGroupMutationEnqueue[] = [];
    const runtime = createGroupStateRouteTestRuntime({ writeGroupAppInbox: capturePresenceReceipt(enqueued) });
    const abortedBody = new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(new TextEncoder().encode('{"generationId":"generation-'));
            controller.error(new DOMException('Cannot read body', 'AbortError'));
        }
    });

    const response = await runtime.app.request(`${PRESENCE_HEARTBEAT_ROUTE.path}/requests/aborted-heartbeat-request`, {
        method: PRESENCE_HEARTBEAT_ROUTE.method,
        headers: { 'content-type': 'application/json' },
        body: abortedBody
    });

    assert.equal(response.status, 400);
    assert.equal(decodeApiMutationFailure(await response.json())?.code, 'api-mutation-request-body-unreadable');
    assert.equal(enqueued.length, 0);
});

test('a presence heartbeat body that fails for a reason other than the client stopping answers 500', async () => {
    const enqueued: AuthenticatedGroupMutationEnqueue[] = [];
    const runtime = createGroupStateRouteTestRuntime({ writeGroupAppInbox: capturePresenceReceipt(enqueued) });
    const failingBody = new ReadableStream<Uint8Array>({
        start(controller) {
            controller.error(new Error('Request body was read twice'));
        }
    });

    const response = await runtime.app.request(`${PRESENCE_HEARTBEAT_ROUTE.path}/requests/failing-heartbeat-request`, {
        method: PRESENCE_HEARTBEAT_ROUTE.method,
        headers: { 'content-type': 'application/json' },
        body: failingBody
    });

    assert.equal(response.status, 500);
    assert.equal(enqueued.length, 0);
});

test('inactive group presence returns the current snapshot as a no-op', async () => {
    const snapshot = createGroupStateRouteSnapshot('room-1');
    const inactiveResult: InactiveGroupPresenceResult = {
        status: 'inactive',
        sessionId: 'alice-session',
        generationId: 'generation-closed'
    };
    let currentSnapshotReads = 0;
    const runtime = createGroupStateRouteTestRuntime({
        groupService: {
            readCurrentSnapshot: () => {
                currentSnapshotReads += 1;
                return Promise.resolve(snapshot);
            }
        },
        writeGroupAppInbox: () => Promise.resolve(inactiveResult)
    });

    const response = await requestPresenceMutation(runtime.app, PRESENCE_CONNECT_ROUTE, {
        generationId: inactiveResult.generationId,
        connectionGenerationId: 'ws-generation-connect',
        publicationKey: null,
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: 1,
        expiresAtEpochMs: 2,
        requestId: 'closed-generation-request'
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), snapshot);
    assert.equal(currentSnapshotReads, 1);
});

test('a presence connect naming a dead connection generation answers the stale-generation denial', async () => {
    let currentSnapshotReads = 0;
    const runtime = createGroupStateRouteTestRuntime({
        groupService: {
            readCurrentSnapshot: () => {
                currentSnapshotReads += 1;
                return Promise.resolve(createGroupStateRouteSnapshot('room-1'));
            }
        },
        writeGroupAppInbox: () =>
            Promise.reject(
                new GroupPolicyDeniedError({
                    allowed: false,
                    code: 'stale-generation',
                    message: 'The asserted connection generation is not a live one.'
                })
            )
    });

    const response = await requestPresenceMutation(runtime.app, PRESENCE_CONNECT_ROUTE, {
        generationId: 'generation-fresh',
        connectionGenerationId: 'ws-generation-closed',
        publicationKey: null,
        requestId: 'stale-generation-request'
    });

    assert.equal(response.status, 403);
    assert.deepEqual(decodeApiMutationFailure(await response.json()), {
        type: 'api-mutation-failure',
        version: 'canonical.v2',
        code: 'stale-generation',
        status: 403,
        message: 'The asserted connection generation is not a live one.',
        issues: null,
        denial: {
            code: 'stale-generation',
            message: 'The asserted connection generation is not a live one.',
            details: null
        },
        retry: null
    });
    assert.equal(currentSnapshotReads, 0);
});

test('group presence route rejects a receipt before its cleanup read', async () => {
    let currentSnapshotReads = 0;
    const runtime = createGroupStateRouteTestRuntime({
        groupService: {
            readCurrentSnapshot: () => {
                currentSnapshotReads += 1;
                return Promise.resolve(createGroupStateRouteSnapshot('room-1'));
            }
        },
        writeGroupAppInbox: () =>
            Promise.resolve(
                createGroupPresenceReceipt({
                    outcome: 'rejected',
                    rejection: 'Presence rejected by current authority'
                })
            )
    });

    const response = await requestPresenceMutation(runtime.app, PRESENCE_CONNECT_ROUTE, {
        generationId: 'generation-1',
        connectionGenerationId: 'ws-generation-connect',
        publicationKey: null,
        actorPrincipalId: 'forged-actor',
        actorSessionId: 'forged-session',
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: 1,
        expiresAtEpochMs: 2
    });

    assert.equal(response.status, 400);
    assert.deepEqual(decodeApiMutationFailure(await response.json()), {
        type: 'api-mutation-failure',
        version: 'canonical.v2',
        code: 'group-mutation-rejected',
        status: 400,
        message: 'Presence rejected by current authority',
        issues: [
            {
                code: 'group-mutation-rejected',
                path: null,
                message: 'Presence rejected by current authority',
                details: null
            }
        ],
        denial: null,
        retry: null
    });
    assert.equal(currentSnapshotReads, 0);
});

function createPresenceResponseService(
    snapshot: ReturnType<typeof createGroupStateRouteSnapshot>,
    onCurrentSnapshotRead: () => void
) {
    return {
        listSnapshots: () => Promise.resolve([]),
        listSnapshotsForPrincipal: () => Promise.resolve([]),
        readSnapshot: () => Promise.resolve(undefined),
        readCurrentSnapshot: () => {
            onCurrentSnapshotRead();
            return Promise.resolve(snapshot);
        },
        listEvents: () => Promise.resolve([]),
        listRecentEvents: () => Promise.resolve([]),
        listEventPage: () => Promise.resolve({ events: [], hasMore: false })
    };
}

function capturePresenceReceipt(
    enqueued: AuthenticatedGroupMutationEnqueue[]
): WriteGroupAppInbox {
    return (_authority, entry) => {
        enqueued.push(entry);
        return Promise.resolve(
            createGroupPresenceReceipt({ outcome: 'applied', rejection: null })
        );
    };
}

interface CreateGroupPresenceReceiptInput {
    readonly outcome: GroupMutationReceipt['outcome'];
    readonly rejection: string | null;
}

function createGroupPresenceReceipt(
    input: CreateGroupPresenceReceiptInput
): GroupMutationReceipt {
    return {
        commandId: 'presence-command',
        requestId: 'presence-request',
        commandHash: 'presence-hash',
        aggregateRef: { ...TEST_GROUP_SCOPE, groupId: 'room-1' },
        outcome: input.outcome,
        attemptCount: 1,
        acceptedStorageRevision: input.outcome === 'rejected' ? null : 1,
        snapshotVersion: 1,
        causalRevision: { groupRevision: 1, presenceRevision: 1 },
        eventId: null,
        outboxIds: [],
        joinCode: null,
        joinCodeExpiresAtEpochMs: null,
        subscriptionOutcome: null,
        rejection: input.rejection
    };
}

interface PresenceMutationRoute {
    readonly path: string;
    readonly method: 'POST' | 'PUT';
}

async function requestPresenceMutation(
    app: ReturnType<typeof createGroupStateRouteTestRuntime>['app'],
    route: PresenceMutationRoute,
    body: ApiMutationFailureJsonObject
): Promise<Response> {
    const { requestId: candidate, ...requestBody } = body;
    const requestId = typeof candidate === 'string' ? candidate : 'group-route-presence-default';
    return await app.request(`${route.path}/requests/${encodeURIComponent(requestId)}`, {
        method: route.method,
        headers: { 'content-type': 'application/json', 'x-request-id': GROUP_ROUTE_TRACE_ID },
        body: JSON.stringify(requestBody)
    });
}

test('group REST presence lifecycle requires a valid generation before enqueue', async () => {
    const writeCalls: AuthenticatedGroupMutationEnqueue[] = [];
    const { app, sessionPath } = createPresenceValidationRuntime(writeCalls);

    await verifyMalformedPresenceRequests(app, sessionPath);
    assert.equal(writeCalls.length, 0);
    await verifyValidPresenceRequests(app, sessionPath);
    assert.equal(writeCalls.length, 4);
});

function createPresenceValidationRuntime(
    writeCalls: AuthenticatedGroupMutationEnqueue[]
): {
    readonly app: ReturnType<typeof createRejectingGroupStateRouteTestRuntime>['app'];
    readonly sessionPath: string;
} {
    const snapshot = createOwnerGroupStateRouteSnapshot('room-1', ['alice']);
    const { app } = createRejectingGroupStateRouteTestRuntime({
        session: createLiveGroupStateRouteAuthSession('alice'),
        groupService: {
            readCurrentSnapshot: () => Promise.resolve(snapshot)
        },
        writeGroupAppInbox: (_authority, enqueue) => {
            writeCalls.push(enqueue);
            return Promise.resolve(
                createGroupPresenceReceipt({ outcome: 'applied', rejection: null })
            );
        }
    });
    return {
        app,
        sessionPath: API_BASE
    };
}

async function verifyMalformedPresenceRequests(
    app: ReturnType<typeof createRejectingGroupStateRouteTestRuntime>['app'],
    sessionPath: string
): Promise<void> {
    const malformed = [
        { method: 'PUT', path: sessionPath, body: {} },
        {
            method: 'POST',
            path: `${sessionPath}/heartbeat`,
            body: { generationId: { forged: true } }
        },
        {
            method: 'POST',
            path: `${sessionPath}/heartbeat`,
            body: { generationId: 'generation-1', publicationKey: null, lastHeartbeatAtEpochMs: -1 }
        },
        {
            method: 'POST',
            path: `${sessionPath}/disconnect`,
            body: {
                generationId: 'generation-1',
                lastHeartbeatAtEpochMs: 2,
                disconnectedAtEpochMs: 1
            }
        },
        { method: 'POST', path: `${sessionPath}/drain`, body: {} },
        {
            method: 'POST',
            path: `${sessionPath}/drain`,
            body: { generationId: 'generation-1', publicationKey: null }
        }
    ] as const;
    for (const [index, testCase] of malformed.entries()) {
        const response = await app.request(
            `${testCase.path}/requests/group-route-malformed-presence-${index}`,
            {
                method: testCase.method,
                headers: AUTHENTICATED_HEADERS,
                body: JSON.stringify(testCase.body)
            }
        );
        assert.equal(response.status, 400, testCase.path);
        assert.equal((await response.json()).type, 'api-mutation-failure');
    }
}

async function verifyValidPresenceRequests(
    app: ReturnType<typeof createRejectingGroupStateRouteTestRuntime>['app'],
    sessionPath: string
): Promise<void> {
    for (
        const testCase of [
            { method: 'PUT', path: sessionPath },
            { method: 'POST', path: `${sessionPath}/heartbeat` },
            { method: 'POST', path: `${sessionPath}/disconnect` },
            { method: 'POST', path: `${sessionPath}/drain` }
        ] as const
    ) {
        const response = await app.request(
            `${testCase.path}/requests/group-route-valid-presence-${testCase.method.toLowerCase()}`,
            {
                method: testCase.method,
                headers: AUTHENTICATED_HEADERS,
                body: JSON.stringify(
                    testCase.path.endsWith('/drain') ? { generationId: 'generation-1' } : {
                        generationId: 'generation-1',
                        lastHeartbeatAtEpochMs: 1,
                        expiresAtEpochMs: 1,
                        ...(testCase.method === 'PUT' ? { connectionGenerationId: 'ws-generation-1' } : {}),
                        ...(testCase.path.endsWith('/disconnect') ? {} : { publicationKey: null }),
                        ...(testCase.path.endsWith('/disconnect') ? { disconnectedAtEpochMs: 1 } : {})
                    }
                )
            }
        );
        assert.equal(response.status, 200, testCase.path);
    }
}
