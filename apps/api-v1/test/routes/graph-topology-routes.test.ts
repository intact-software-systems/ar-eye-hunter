import { test } from 'bun:test';
import type { Hono } from 'hono';
import assert from 'node:assert/strict';

import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { RtcTopologyRepositoryInvariantCorruptionError } from '@shared-server/rallar-system/topology/persistence/rtc-topology-errors.ts';
import { toTopologyReshapeBounds } from '@shared-server/rallar-system/topology/planning/reshape-gate/to-topology-reshape-bounds.ts';
import { computeRtcTopologyInputFingerprint } from '@shared-server/rallar-system/topology/replay/work/rtc-topology-input-fingerprint.ts';
import type { RttMeasurementInfo } from '@shared/api/api-config.ts';
import type {
    EffectiveGroupTopologyConfig,
    GraphDiagnosticReadResponse,
    PendingTopologyReplan
} from '@shared/api/graph-topology-management-types.ts';
import type { GroupActivationCondition } from '@shared/api/group-lifecycle/activation-status/compute-group-activation-condition.ts';
import type { GroupFormationView } from '@shared/api/group-lifecycle/group-formation-view.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import { resolveGroupLifecyclePolicyPreset } from '@shared/api/group-lifecycle/group-lifecycle-policy-presets.ts';
import type { GroupLifecyclePolicy, GroupLifecycleState } from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import { toCanonicalGroupTopologyConfigPatch } from '@shared/api/group-topology-config-canonical.ts';
import type { GroupRef, GroupSnapshot, GroupStateCausalRevision } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type { TopologyReshapeGateState } from '@shared/api/topology-plan/topology-reshape-gate.ts';
import { Either } from '@shared/resilience/Either.ts';

import { createTestGroup } from '../../../../packages/tests/create-test-group.ts';
import * as graphTopologyRoutes from '../../src/routes/graph-topology-routes.ts';
import { createTracedApiTestApp } from '../services/create-traced-api-test-app.ts';

const TEST_SCOPE: StateScope = {
    applicationId: 'app-1',
    workspaceId: 'workspace-1'
};
const TOPOLOGY_MUTATION_BASE = '/api/state/apps/app-1/workspaces/workspace-1/groups/room-1/topology';
const TOPOLOGY_MUTATION_CASES = [
    { method: 'PUT', path: 'config', body: { config: { topologyKind: 'tree' } } },
    { method: 'DELETE', path: 'config' },
    { method: 'PUT', path: 'override', body: { config: { degreeLimit: 4 } } },
    { method: 'DELETE', path: 'override' },
    { method: 'POST', path: 'reconfigure', body: { publish: false } }
] as const;

test('topology mutations expose only path-owned request identities', async () => {
    const calls: Parameters<graphTopologyRoutes.WriteTopologyAppInbox>[1][] = [];
    const app = createRouteApp({
        group: createGroupSnapshot('room-1', ['owner']),
        writeTopologyAppInbox: (_authority, reservation) => {
            calls.push(reservation);
            return createTopologyAppInboxResult(reservation);
        }
    });

    for (const [index, mutation] of TOPOLOGY_MUTATION_CASES.entries()) {
        const requestId = `topology-request-${String(index).padStart(4, '0')}`;
        const response = await app.request(
            `${TOPOLOGY_MUTATION_BASE}/${mutation.path}/requests/${requestId}`,
            {
                method: mutation.method,
                headers: { authorization: 'Bearer token' },
                ...('body' in mutation ? { body: JSON.stringify(mutation.body) } : {})
            }
        );
        assert.equal(response.status, 200, `${mutation.method} ${mutation.path}`);
    }

    assert.deepEqual(calls.map((call) => call.requestId), [
        'topology-request-0000',
        'topology-request-0001',
        'topology-request-0002',
        'topology-request-0003',
        'topology-request-0004'
    ]);
    assert.deepEqual(calls.map((call) => call.operation), [
        'putConfig',
        'deleteConfig',
        'putOverride',
        'deleteOverride',
        'reconfigureTopology'
    ]);
    assert.ok(
        calls.every(
            (call) => call.callerId === 'owner' && call.groupRef.groupId === 'room-1'
        )
    );
});

test('scoped graph routes pass scope and group refs to diagnostics', async () => {
    const calls: object[] = [];
    const group = createGroupSnapshot('room-1', ['owner']);
    const app = createRouteApp({
        group,
        graphDiagnostics: {
            readScopedGlobalGraphDiagnostic: (scope, options) => {
                calls.push({ kind: 'global', scope, options });
                return Either.ofRight(createGraphResponse({
                    ...scope,
                    groupId: '__global__'
                }));
            },
            readGroupGraphDiagnostic: (groupRef, options) => {
                calls.push({ kind: 'group', groupRef, options });
                return Either.ofRight(createGraphResponse(groupRef));
            }
        }
    });

    const globalResponse = await app.request(
        '/api/state/apps/app-1/workspaces/workspace-1/graphs/global' +
            '?includeMeasured=true&refresh=always'
    );
    const groupResponse = await app.request(
        '/api/state/apps/app-1/workspaces/workspace-1/groups/room-1/graphs/latest'
    );

    assert.equal(globalResponse.status, 200);
    assert.equal(groupResponse.status, 200);
    assert.deepEqual((await globalResponse.json()).groupRef, {
        ...TEST_SCOPE,
        groupId: '__global__'
    });
    assert.deepEqual((await groupResponse.json()).groupRef, {
        ...TEST_SCOPE,
        groupId: 'room-1'
    });
    assert.deepEqual(calls, [
        {
            kind: 'global',
            scope: TEST_SCOPE,
            options: { includeMeasured: true, refresh: 'always' }
        },
        {
            kind: 'group',
            groupRef: { ...TEST_SCOPE, groupId: 'room-1' },
            options: { includeMeasured: false, refresh: 'if-missing' }
        }
    ]);
});

test('strict read auth allows active members and rejects non-members', async () => {
    const intruderApp = createRouteApp({
        group: createGroupSnapshot('room-1', ['owner']),
        session: createIssuedSession('intruder', 'intruder-session'),
        strictReadAuthorization: true
    });

    const denied = await intruderApp.request(
        '/api/state/apps/app-1/workspaces/workspace-1/groups/room-1/topology',
        { headers: { authorization: 'Bearer token' } }
    );

    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).code, 'group-policy-denied');

    const ownerApp = createRouteApp({
        group: createGroupSnapshot('room-1', ['owner']),
        session: createIssuedSession('owner', 'owner-session'),
        strictReadAuthorization: true
    });

    const allowed = await ownerApp.request(
        '/api/state/apps/app-1/workspaces/workspace-1/groups/room-1/topology',
        { headers: { authorization: 'Bearer token' } }
    );

    assert.equal(allowed.status, 200);
});

test('strict graph and topology policy uses one durable current snapshot', async () => {
    let durableReads = 0;
    const app = createRouteApp({
        group: createGroupSnapshot('room-1', ['owner']),
        session: createIssuedSession('owner', 'owner-session'),
        strictReadAuthorization: true,
        onCurrentGroupRead: () => durableReads += 1
    });

    const response = await app.request(
        '/api/state/apps/app-1/workspaces/workspace-1/groups/room-1/graphs/latest',
        { headers: { authorization: 'Bearer token' } }
    );

    assert.equal(response.status, 200);
    assert.equal(durableReads, 1);
});

test('strict read auth rejects unauthenticated scoped global graph diagnostics', async () => {
    let authCalls = 0;
    const app = createRouteApp({
        strictReadAuthorization: true,
        requireApiAuthSession: () => {
            authCalls += 1;
            throw new Error('Unauthorized: missing auth session');
        }
    });

    const denied = await app.request(
        '/api/state/apps/app-1/workspaces/workspace-1/graphs/global'
    );

    assert.equal(denied.status, 401);
    assert.equal(authCalls, 1);
});

test('topology writes require group manager or platform admin auth', async () => {
    const memberApp = createRouteApp({
        group: createGroupSnapshot('room-1', ['owner', 'member']),
        session: createIssuedSession('member', 'member-session')
    });
    const memberDenied = await memberApp.request(
        toTopologyMutationRequestPath('config', 'topology-member-denied-0001'),
        {
            method: 'PUT',
            headers: { authorization: 'Bearer token' },
            body: JSON.stringify({ config: { topologyKind: 'tree' } })
        }
    );
    assert.equal(memberDenied.status, 403);

    const ownerCalls: Parameters<graphTopologyRoutes.WriteTopologyAppInbox>[1][] = [];
    const ownerApp = createRouteApp({
        group: createGroupSnapshot('room-1', ['owner']),
        session: createIssuedSession('owner', 'owner-session'),
        writeTopologyAppInbox: (_authority, reservation) => {
            ownerCalls.push(reservation);
            return createTopologyAppInboxResult(reservation);
        }
    });
    const ownerAllowed = await ownerApp.request(
        toTopologyMutationRequestPath('config', 'topology-owner-allowed-0001'),
        {
            method: 'PUT',
            headers: { authorization: 'Bearer token' },
            body: JSON.stringify({ config: { topologyKind: 'tree' } })
        }
    );
    assert.equal(ownerAllowed.status, 200);
    assert.equal(
        ownerCalls[0]?.callerId,
        'owner'
    );
    assert.deepEqual((await ownerCalls[0]?.materialize())?.payload, {
        operation: 'putConfig',
        config: toCanonicalGroupTopologyConfigPatch({ topologyKind: 'tree' })
    });

    const adminCalls: Parameters<graphTopologyRoutes.WriteTopologyAppInbox>[1][] = [];
    const adminApp = createRouteApp({
        group: createGroupSnapshot('room-1', ['owner']),
        session: createIssuedSession('platform-admin', 'admin-session'),
        adminClientIds: ['platform-admin'],
        writeTopologyAppInbox: (_authority, reservation) => {
            adminCalls.push(reservation);
            return createTopologyAppInboxResult(reservation);
        }
    });
    const adminAllowed = await adminApp.request(
        toTopologyMutationRequestPath('config', 'topology-admin-allowed-0001'),
        {
            method: 'PUT',
            headers: { authorization: 'Bearer token' },
            body: JSON.stringify({ config: { topologyKind: 'mesh' } })
        }
    );
    assert.equal(adminAllowed.status, 200);
    assert.equal(
        (await adminCalls[0]?.materialize())?.actor.principalId,
        'platform-admin'
    );
    assert.equal(
        adminCalls[0]?.callerId,
        'platform-admin'
    );
});

test('all topology mutation routes submit complete AppInbox commands', async () => {
    const appInboxCommands: Array<{
        authority: Parameters<graphTopologyRoutes.WriteTopologyAppInbox>[0];
        enqueue: Parameters<graphTopologyRoutes.WriteTopologyAppInbox>[1];
    }> = [];
    const app = createRouteApp({
        group: createGroupSnapshot('room-1', ['owner']),
        session: createIssuedSession('owner', 'owner-session'),
        writeTopologyAppInbox: (authority, enqueue) => {
            appInboxCommands.push({ authority, enqueue });
            return createTopologyAppInboxResult(enqueue);
        }
    });

    const mutations: readonly Readonly<{
        method: 'PUT' | 'DELETE' | 'POST';
        path: 'config' | 'override' | 'reconfigure';
        requestId: string;
        body?: object;
    }>[] = [
        {
            method: 'PUT',
            path: 'config',
            requestId: 'topology-config-put-0001',
            body: { config: { topologyKind: 'tree' } }
        },
        { method: 'DELETE', path: 'config', requestId: 'topology-config-delete-0001' },
        {
            method: 'PUT',
            path: 'override',
            requestId: 'topology-override-put-0001',
            body: { config: { degreeLimit: 4 }, ttlMs: 5_000 }
        },
        { method: 'DELETE', path: 'override', requestId: 'topology-override-delete-0001' },
        {
            method: 'POST',
            path: 'reconfigure',
            requestId: 'topology-reconfigure-0001',
            body: { options: { topologyKind: 'mesh' }, publish: false }
        }
    ];

    for (const mutation of mutations) {
        const response = await app.request(
            toTopologyMutationRequestPath(mutation.path, mutation.requestId),
            {
                method: mutation.method,
                headers: { authorization: 'Bearer token', 'x-request-id': `trace-${mutation.requestId}` },
                ...(mutation.body === undefined ? {} : { body: JSON.stringify(mutation.body) })
            }
        );
        assert.equal(response.status, 200);
    }

    assert.deepEqual(
        appInboxCommands.map((value) => value.enqueue.operation),
        [
            'putConfig',
            'deleteConfig',
            'putOverride',
            'deleteOverride',
            'reconfigureTopology'
        ]
    );
    for (const value of appInboxCommands) {
        const command = await value.enqueue.materialize();
        assert.equal(value.authority.accessToken, 'owner-token');
        assert.equal(value.enqueue.requestId, command.requestId);
        assert.equal(value.enqueue.traceId, `trace-${value.enqueue.requestId}`);
        assert.equal(value.enqueue.callerId, 'owner');
        assert.deepEqual(command.actor, {
            principalId: 'owner',
            sessionId: 'owner-session'
        });
        assert.deepEqual(command.groupRef, {
            ...TEST_SCOPE,
            groupId: 'room-1'
        });
        assert.match(command.commandHash, /^sha256:[0-9a-f]{64}$/u);
        assert.equal(command.capturedAtEpochMs, 123_456);
        assert.equal(typeof command.operation, 'string');
        assert.equal(typeof command.payload, 'object');
    }
});

test('topology AppInbox reservations preserve scoped target components', async () => {
    const contexts: Array<Readonly<{ callerId: string; groupRef: GroupRef; }>> = [];
    const refs = [
        { applicationId: 'app:a', workspaceId: 'workspace', groupId: 'room' },
        { applicationId: 'app', workspaceId: 'a:workspace', groupId: 'room' }
    ] as const;

    for (const ref of refs) {
        const app = createRouteApp({
            group: createGroupSnapshot(ref.groupId, ['owner'], ref),
            session: createIssuedSession('owner', 'owner-session'),
            writeTopologyAppInbox: (_authority, reservation) => {
                contexts.push({
                    callerId: reservation.callerId,
                    groupRef: reservation.groupRef
                });
                return createTopologyAppInboxResult(reservation);
            }
        });
        const response = await app.request(
            `/api/state/apps/${encodeURIComponent(ref.applicationId)}/workspaces/${encodeURIComponent(ref.workspaceId)}/groups/${
                encodeURIComponent(ref.groupId)
            }/topology/config/requests/topology-context-request-${contexts.length}`,
            {
                method: 'PUT',
                headers: { authorization: 'Bearer token' },
                body: JSON.stringify({ config: { topologyKind: 'tree' } })
            }
        );
        assert.equal(response.status, 200);
    }

    assert.deepEqual(contexts, [
        {
            callerId: 'owner',
            groupRef: { applicationId: 'app:a', workspaceId: 'workspace', groupId: 'room' }
        },
        {
            callerId: 'owner',
            groupRef: { applicationId: 'app', workspaceId: 'a:workspace', groupId: 'room' }
        }
    ]);
    assert.notDeepEqual(contexts[0], contexts[1]);
});

test(
    'topology mutations return after commit while explicit reconfigure forwards options',
    async () => {
        const calls: Parameters<graphTopologyRoutes.WriteTopologyAppInbox>[1][] = [];
        const app = createRouteApp({
            group: createGroupSnapshot('room-1', ['owner']),
            session: createIssuedSession('owner', 'owner-session'),
            writeTopologyAppInbox: (_authority, reservation) => {
                calls.push(reservation);
                return createTopologyAppInboxResult(reservation);
            }
        });

        assert.equal(
            (await app.request(
                toTopologyMutationRequestPath('override', 'topology-override-put-0002'),
                {
                    method: 'PUT',
                    headers: { authorization: 'Bearer token' },
                    body: JSON.stringify({ config: { degreeLimit: 4 }, ttlMs: 5_000 })
                }
            )).status,
            200
        );
        assert.equal(
            (await app.request(
                toTopologyMutationRequestPath('config', 'topology-config-delete-0002'),
                {
                    method: 'DELETE',
                    headers: { authorization: 'Bearer token' }
                }
            )).status,
            200
        );
        assert.equal(
            (await app.request(
                toTopologyMutationRequestPath('override', 'topology-override-delete-0002'),
                {
                    method: 'DELETE',
                    headers: { authorization: 'Bearer token' }
                }
            )).status,
            200
        );
        const reconfigureResponse = await app.request(
            toTopologyMutationRequestPath('reconfigure', 'topology-reconfigure-0002'),
            {
                method: 'POST',
                headers: { authorization: 'Bearer token' },
                body: JSON.stringify({ options: { topologyKind: 'tree' }, publish: false })
            }
        );

        assert.equal(reconfigureResponse.status, 200);
        assert.deepEqual(
            await Promise.all(calls.map(async (call) => (await call.materialize()).payload)),
            [
                {
                    operation: 'putOverride',
                    config: toCanonicalGroupTopologyConfigPatch({ degreeLimit: 4 }),
                    ttlMs: 5_000,
                    expiresAtEpochMs: null
                },
                { operation: 'deleteConfig', target: 'config' },
                { operation: 'deleteOverride', target: 'override' },
                {
                    operation: 'reconfigureTopology',
                    requestOptions: toCanonicalGroupTopologyConfigPatch({ topologyKind: 'tree' }),
                    publish: false
                }
            ]
        );
    }
);

test('all noncanonical topology mutation paths return 404 without enqueue', async () => {
    const calls: Parameters<graphTopologyRoutes.WriteTopologyAppInbox>[1][] = [];
    const app = createRouteApp({
        group: createGroupSnapshot('room-1', ['owner']),
        session: createIssuedSession('owner', 'owner-session'),
        writeTopologyAppInbox: (_authority, reservation) => {
            calls.push(reservation);
            return createTopologyAppInboxResult(reservation);
        }
    });

    for (
        const mutation of [
            { method: 'PUT', path: 'config', body: { config: { topologyKind: 'tree' } } },
            { method: 'DELETE', path: 'config' },
            { method: 'PUT', path: 'override', body: { config: { degreeLimit: 4 } } },
            { method: 'DELETE', path: 'override' },
            { method: 'POST', path: 'reconfigure' }
        ] as const
    ) {
        const response = await app.request(
            `/api/state/apps/app-1/workspaces/workspace-1/groups/room-1/topology/${mutation.path}`,
            {
                method: mutation.method,
                headers: { authorization: 'Bearer token' },
                ...('body' in mutation ? { body: JSON.stringify(mutation.body) } : {})
            }
        );
        assert.equal(response.status, 404, `${mutation.method} ${mutation.path}`);
    }
    assert.deepEqual(calls, []);
});

test('all topology mutation routes reject header and body request identities', async () => {
    const calls: Parameters<graphTopologyRoutes.WriteTopologyAppInbox>[1][] = [];
    const app = createRouteApp({
        group: createGroupSnapshot('room-1', ['owner']),
        session: createIssuedSession('owner', 'owner-session'),
        writeTopologyAppInbox: (_authority, reservation) => {
            calls.push(reservation);
            return createTopologyAppInboxResult(reservation);
        }
    });
    const mutations = [
        {
            method: 'PUT',
            path: 'config',
            body: { requestId: 'topology-body-config-0001', config: { topologyKind: 'tree' } }
        },
        { method: 'DELETE', path: 'config', body: { requestId: 'topology-body-delete-0001' } },
        {
            method: 'PUT',
            path: 'override',
            body: { requestId: 'topology-body-override-0001', config: { degreeLimit: 4 } }
        },
        { method: 'DELETE', path: 'override', body: { requestId: 'topology-body-delete-0002' } },
        {
            method: 'POST',
            path: 'reconfigure',
            body: { requestId: 'topology-body-reconfigure-0001', publish: false }
        }
    ] as const;

    for (const [index, mutation] of mutations.entries()) {
        for (const identity of ['header', 'body'] as const) {
            const response = await app.request(
                toTopologyMutationRequestPath(
                    mutation.path,
                    `topology-strict-identity-${index}`
                ),
                {
                    method: mutation.method,
                    headers: {
                        authorization: 'Bearer token',
                        ...(identity === 'header'
                            ? { 'Idempotency-Key': 'topology-header-identity-0001' }
                            : {})
                    },
                    ...(identity === 'body'
                        ? { body: JSON.stringify(mutation.body) }
                        : mutation.method === 'DELETE'
                        ? {}
                        : { body: JSON.stringify({ ...mutation.body, requestId: undefined }) })
                }
            );
            assert.equal(
                response.status,
                400,
                `${mutation.method} ${mutation.path} ${identity}`
            );
            assert.equal((await response.json()).type, 'api-mutation-failure');
        }
    }
    assert.deepEqual(calls, []);
});

test('graph topology routes map missing groups and validation errors', async () => {
    const missingApp = createRouteApp({ group: undefined });
    const missing = await missingApp.request(
        '/api/state/apps/app-1/workspaces/workspace-1/groups/missing/topology'
    );
    assert.equal(missing.status, 404);

    const invalidApp = createRouteApp({
        group: createGroupSnapshot('room-1', ['owner']),
        session: createIssuedSession('owner', 'owner-session'),
        writeTopologyAppInbox: () => {
            throw Object.assign(new Error('invalid config'), {
                status: 422,
                issues: [{
                    code: 'invalid-positive-integer',
                    path: ['degreeLimit'],
                    message: 'degreeLimit must be a positive integer',
                    details: { value: 0 }
                }]
            });
        }
    });
    const invalid = await invalidApp.request(
        toTopologyMutationRequestPath('config', 'topology-invalid-config-0001'),
        {
            method: 'PUT',
            headers: { authorization: 'Bearer token' },
            body: JSON.stringify({ config: { degreeLimit: 0 } })
        }
    );

    assert.equal(invalid.status, 422);
    assert.deepEqual((await invalid.json()).issues, [{
        code: 'invalid-positive-integer',
        path: ['degreeLimit'],
        message: 'degreeLimit must be a positive integer',
        details: { value: 0 }
    }]);
});

interface RouteAppOptions {
    readonly group?: GroupSnapshot;
    readonly session?: ReturnType<typeof createIssuedSession>;
    readonly adminClientIds?: readonly string[];
    readonly requireApiAuthSession?: GraphTopologyRouteRequireApiAuthSession;
    readonly graphDiagnostics?: Partial<graphTopologyRoutes.GraphTopologyRouteDependencies['graphDiagnostics']>;
    readonly topologyQuery?: Partial<graphTopologyRoutes.GraphTopologyRouteDependencies['topologyQuery']>;
    readonly readPlannedLayoutFingerprint?: graphTopologyRoutes.GraphTopologyRouteDependencies['readPlannedLayoutFingerprint'];
    readonly readPendingPresenceSummaryWorkCount?: graphTopologyRoutes.GraphTopologyRouteDependencies['readPendingPresenceSummaryWorkCount'];
    readonly readLifecyclePolicy?: graphTopologyRoutes.GraphTopologyRouteDependencies['readLifecyclePolicy'];
    readonly topologyPlanning?: Partial<graphTopologyRoutes.GraphTopologyRouteDependencies['topologyPlanning']>;
    readonly writeTopologyAppInbox?: graphTopologyRoutes.WriteTopologyAppInbox;
    readonly onCurrentGroupRead?: () => void;
    readonly strictReadAuthorization?: boolean;
    readonly reshapeGates?: graphTopologyRoutes.GraphTopologyRouteDependencies['reshapeGates'];
}

function createRouteApp(options: RouteAppOptions): Hono {
    const app = createTracedApiTestApp();
    graphTopologyRoutes.registerGraphTopologyRoutes(app, {
        isTemporaryGroupAvailable: async () => {
            throw new Error('Unexpected temporary room availability read');
        },
        groupStateService: createRouteGroupStateService(options),
        requireApiAuthSession: options.requireApiAuthSession ??
            (() => Promise.resolve(options.session ?? createIssuedSession('owner', 'owner-session'))),
        adminClientIds: options.adminClientIds ?? [],
        strictReadAuthorization: options.strictReadAuthorization ?? false,
        readLifecyclePolicy: options.readLifecyclePolicy ??
            (() =>
                Promise.resolve({
                    status: 'present' as const,
                    policy: resolveGroupLifecyclePolicyPreset('optimistic')
                })),
        graphDiagnostics: {
            readScopedGlobalGraphDiagnostic: options.graphDiagnostics?.readScopedGlobalGraphDiagnostic ??
                ((scope) => Either.ofRight(createGraphResponse({ ...scope, groupId: '__global__' }))),
            readGroupGraphDiagnostic: options.graphDiagnostics?.readGroupGraphDiagnostic ??
                ((groupRef) => Either.ofRight(createGraphResponse(groupRef)))
        },
        topologyQuery: createRouteTopologyQuery(options),
        topologyPlanning: {
            readTopologyPlanningAuthority: options.topologyPlanning?.readTopologyPlanningAuthority ??
                readDefaultPlanningAuthority
        },
        readPlannedLayoutFingerprint: options.readPlannedLayoutFingerprint ?? (() => Promise.resolve(null)),
        readPendingPresenceSummaryWorkCount: options.readPendingPresenceSummaryWorkCount ?? (() => Promise.resolve(0)),
        reshapeGates: options.reshapeGates ?? { readTopologyReshapeGate: () => Promise.resolve(null) },
        writeTopologyAppInbox: options.writeTopologyAppInbox ??
            ((_authority, reservation) => createTopologyAppInboxResult(reservation)),
        now: () => 123_456
    });
    return app;
}

function createRouteGroupStateService(
    options: RouteAppOptions
): graphTopologyRoutes.GraphTopologyRouteDependencies['groupStateService'] {
    return {
        readCurrentSnapshot: (ref: GroupRef) => {
            options.onCurrentGroupRead?.();
            return Promise.resolve(
                options.group &&
                    options.group.group.applicationId === ref.applicationId &&
                    options.group.group.workspaceId === ref.workspaceId &&
                    options.group.group.groupId === ref.groupId
                    ? options.group
                    : undefined
            );
        }
    };
}

function createRouteTopologyQuery(
    options: RouteAppOptions
): graphTopologyRoutes.GraphTopologyRouteDependencies['topologyQuery'] {
    return {
        readTopologyView: options.topologyQuery?.readTopologyView ??
            ((groupRef) =>
                Promise.resolve({
                    groupRef,
                    overlayId: 'overlay',
                    snapshot: null,
                    acceptedSnapshot: null,
                    config: createTopologyConfigView(),
                    kindFallback: null,
                    pending: null
                })),
        readConfig: options.topologyQuery?.readConfig ??
            (() => Promise.resolve(createTopologyConfigView())),
        readOverride: options.topologyQuery?.readOverride ??
            (() => Promise.resolve(undefined))
    };
}

const readDefaultPlanningAuthority: graphTopologyRoutes.GraphTopologyRoutePlanning['readTopologyPlanningAuthority'] = (
    input
) => Promise.resolve({
    group: input.knownGroup ??
        createGroupSnapshot(input.groupRef.groupId, ['alice'], {
            applicationId: input.groupRef.applicationId,
            workspaceId: input.groupRef.workspaceId
        }),
    config: createTopologyConfigView(),
    kindHysteresisWidths: { meshExitWidth: 0, treeExitWidth: 0 },
    rttReportingDegreeLimit: 5,
    rttMeasurements: [],
    deadLinkReports: [],
    deadLinkEndSessionIds: [],
    rttReplanMinimumLayoutAgeMs: 15_000,
    replanning: 'auto',
    reshapeBounds: toTopologyReshapeBounds({ status: 'absent' }),
    nowEpochMs: 123_456
});

function createTopologyConfigView() {
    const effective: EffectiveGroupTopologyConfig = {
        topologyKind: 'auto',
        degreeLimit: 5,
        treeMinSize: 5,
        meshMinSize: 16,
        meshParamK: 2
    };
    return {
        serverDefaults: effective,
        durable: null,
        temporary: null,
        requestOptions: null,
        effective
    };
}

async function createTopologyAppInboxResult(
    reservation: Parameters<graphTopologyRoutes.WriteTopologyAppInbox>[1]
): ReturnType<graphTopologyRoutes.WriteTopologyAppInbox> {
    const command = await reservation.materialize();
    if (command.operation === 'reconfigureTopology') {
        return {
            status: 'queued',
            groupRef: command.groupRef,
            requestId: command.requestId,
            outboxId: `${command.requestId}:outbox`
        };
    }
    return {
        receipt: {
            commandId: command.requestId,
            requestId: command.requestId,
            commandHash: command.commandHash,
            operation: command.operation,
            outcome: 'no-op',
            attemptCount: 1,
            groupRef: command.groupRef,
            target: command.operation === 'putOverride' ||
                    command.operation === 'deleteOverride'
                ? 'override'
                : 'config',
            acceptedVersion: 1,
            acceptedStorageRevision: null,
            acceptedCreatedAtEpochMs: null,
            acceptedUpdatedAtEpochMs: null,
            acceptedExpiresAtEpochMs: null,
            acceptedConfig: null,
            acceptedCausalRevision: null,
            eventId: null,
            outboxIds: []
        }
    };
}

function createIssuedSession(clientId: string, sessionId: string) {
    return {
        clientId,
        sessionId,
        accessToken: `${clientId}-token`,
        username: clientId,
        issuedAtEpochMs: 100,
        expiresAtEpochMs: 1_000_000
    };
}

type GraphTopologyRouteRequireApiAuthSession = graphTopologyRoutes.GraphTopologyRouteDependencies['requireApiAuthSession'];

function createGraphResponse(groupRef: GroupRef): GraphDiagnosticReadResponse {
    return {
        groupRef,
        snapshot: {
            groupRef,
            predicted: {
                groupRef,
                graph: { nodes: [], edges: [] },
                groupGraph: { nodes: [], edges: [] },
                coreNodes: []
            },
            createdAtEpochMs: 1,
            version: 1
        },
        cache: {
            hit: false,
            refreshed: true
        }
    };
}

function createGroupSnapshot(
    groupId: string,
    memberPrincipalIds: readonly string[],
    scope: StateScope = TEST_SCOPE
): GroupSnapshot {
    return {
        causalRevision: { groupRevision: 1, presenceRevision: 0 },
        group: createTestGroup({
            ...scope,
            groupId,
            displayName: groupId,
            snapshotVersion: 1,
            metadataVersion: 0,
            rosterVersion: 1,
            presenceVersion: 0,
            activeMemberCount: memberPrincipalIds.length,
            ownerPrincipalId: 'owner',
            created: createPrincipalAuditStamp(1, 'owner'),
            updated: createPrincipalAuditStamp(1, 'owner')
        }),
        members: createGroupMembers(groupId, memberPrincipalIds, scope),
        activeSessions: createActiveSessions(groupId, memberPrincipalIds, scope),
        memberCount: memberPrincipalIds.length,
        onlineMemberCount: memberPrincipalIds.length,
        publicationGrants: []
    };
}

function createGroupMembers(
    groupId: string,
    memberPrincipalIds: readonly string[],
    scope: StateScope
): GroupSnapshot['members'] {
    return memberPrincipalIds.map((principalId, index) => ({
        ...scope,
        groupId,
        principalId,
        role: index === 0 ? 'owner' : 'member',
        status: 'active',
        joined: createPrincipalAuditStamp(1, 'owner'),
        updated: createPrincipalAuditStamp(1, 'owner'),
        invitedByPrincipalId: null,
        invitationExpiresAtEpochMs: null,
        left: null,
        removed: null,
        banned: null
    }));
}

function createActiveSessions(
    groupId: string,
    memberPrincipalIds: readonly string[],
    scope: StateScope
): GroupSnapshot['activeSessions'] {
    return memberPrincipalIds.map((principalId) => ({
        ...scope,
        groupId,
        principalId,
        sessionId: `${principalId}-session`,
        generationId: `${principalId}-generation`,
        connectionGenerationId: `${principalId}-ws-generation`,
        publicationKey: null,
        drainingAtEpochMs: null,
        generationVersion: 1,
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: 1,
        expiresAtEpochMs: 60_000,
        status: 'active',
        disconnectedAtEpochMs: null,
        disconnectReason: null
    }));
}

function createPrincipalAuditStamp(atEpochMs: number, principalId: string) {
    return {
        atEpochMs,
        actor: { kind: 'principal' as const, principalId },
        reason: null,
        traceId: null,
        requestId: null
    };
}

function toTopologyMutationRequestPath(path: string, requestId: string): string {
    return '/api/state/apps/app-1/workspaces/workspace-1/groups/room-1/topology/' +
        `${path}/requests/${requestId}`;
}

const FORMATION_PATH = `/api/state/apps/${TEST_SCOPE.applicationId}/workspaces/${TEST_SCOPE.workspaceId}/groups/room-1/formation`;
const ACCEPTED_IDENTITY = { groupRevision: 1, presenceRevision: 0, version: 1, state: 'active' } as const;

async function readFormationView(app: Hono): Promise<GroupFormationView> {
    const response = await app.request(FORMATION_PATH, { headers: { authorization: 'Bearer token' } });
    assert.equal(response.status, 200);
    return await response.json() as GroupFormationView;
}

function withLifecycleState(snapshot: GroupSnapshot, lifecycleState: GroupLifecycleState): GroupSnapshot {
    return { ...snapshot, group: { ...snapshot.group, lifecycleState } };
}

function commandedReplanningPolicy(): GroupLifecyclePolicy {
    const policy = resolveGroupLifecyclePolicyPreset('optimistic');
    return { ...policy, topology: { ...policy.topology, replanning: 'commanded' } };
}

function withActivationStatus(
    snapshot: GroupSnapshot,
    status: Readonly<{ condition: GroupActivationCondition; coverageBasisLayoutIdentity: GroupLayoutIdentity; }>
): GroupSnapshot {
    return {
        ...snapshot,
        group: {
            ...snapshot.group,
            activationStatus: {
                condition: status.condition,
                coverageRate: 0.7,
                coverageBasisLayoutIdentity: status.coverageBasisLayoutIdentity,
                formationEpoch: snapshot.group.formationEpoch,
                evidenceWatermark: { version: 3, createdAtEpochMs: 1_000 },
                publishedAtEpochMs: 1_000
            }
        }
    };
}

function withCausalRevision(snapshot: GroupSnapshot, causalRevision: GroupStateCausalRevision): GroupSnapshot {
    return {
        ...snapshot,
        causalRevision,
        group: {
            ...snapshot.group,
            snapshotVersion: causalRevision.groupRevision,
            presenceVersion: causalRevision.presenceRevision
        }
    };
}

function withAcceptedLayout(snapshot: GroupSnapshot): GroupSnapshot {
    return { ...snapshot, group: { ...snapshot.group, acceptedLayoutIdentity: ACCEPTED_IDENTITY } };
}

/** A planned slot whose identity is the accepted one (or a newer version of it). */
function plannedLayout(groupRef: GroupRef, version: number): RallarOverlayTopologySnapshot {
    return {
        sourceGroupStateCausalRevision: {
            groupRevision: ACCEPTED_IDENTITY.groupRevision,
            presenceRevision: ACCEPTED_IDENTITY.presenceRevision
        },
        state: 'active',
        overlayId: 'overlay',
        groupRef,
        name: 'room-1-overlay',
        topology: 'tree',
        activeSessionIds: [],
        nextHopsBySessionId: {},
        degreeLimit: 2,
        version,
        createdByClientId: 'route-test',
        createdAtEpochMs: 1,
        updatedAtEpochMs: 1
    };
}

/** A layout with one real edge, so readiness is a measured fraction rather than the empty-plan shortcut. */
function layoutWithEdge(
    groupRef: GroupRef,
    version: number,
    sessionIdTo: string
): RallarOverlayTopologySnapshot {
    return {
        ...plannedLayout(groupRef, version),
        activeSessionIds: ['session-a', sessionIdTo],
        nextHopsBySessionId: { 'session-a': [sessionIdTo], [sessionIdTo]: ['session-a'] }
    };
}

function rttFor(sessionIdTo: string): RttMeasurementInfo {
    return { sessionIdFrom: 'session-a', sessionIdTo, rttMs: 5, createdAtEpochMs: 123_456, version: 1 };
}

function allOrNothingPolicy(): GroupLifecyclePolicy {
    const policy = resolveGroupLifecyclePolicyPreset('optimistic');
    return { ...policy, activation: { ...policy.activation, successRate: 1, minimumViableRate: 1 } };
}

function planningAuthorityWith(
    rttMeasurements: readonly RttMeasurementInfo[]
): graphTopologyRoutes.GraphTopologyRoutePlanning {
    return {
        readTopologyPlanningAuthority: (input) =>
            Promise.resolve({
                group: input.knownGroup ?? createGroupSnapshot(input.groupRef.groupId, ['alice']),
                config: createTopologyConfigView(),
                kindHysteresisWidths: { meshExitWidth: 0, treeExitWidth: 0 },
                rttReportingDegreeLimit: 5,
                rttMeasurements,
                deadLinkReports: [],
                deadLinkEndSessionIds: [],
                rttReplanMinimumLayoutAgeMs: 15_000,
                replanning: 'auto' as const,
                reshapeBounds: toTopologyReshapeBounds({ status: 'absent' }),
                nowEpochMs: 123_456
            })
    };
}

function topologyQueryWith(
    planned: RallarOverlayTopologySnapshot | null,
    acceptedSnapshot: RallarOverlayTopologySnapshot | null
) {
    return {
        readTopologyView: (groupRef: GroupRef) =>
            Promise.resolve({
                groupRef,
                overlayId: 'overlay',
                snapshot: planned,
                acceptedSnapshot,
                config: createTopologyConfigView(),
                kindFallback: null,
                pending: null
            })
    };
}

function topologyQueryWithPlanned(version: number, pending: PendingTopologyReplan | null = null) {
    return {
        readTopologyView: (groupRef: GroupRef) =>
            Promise.resolve({
                groupRef,
                overlayId: 'overlay',
                snapshot: plannedLayout(groupRef, version),
                acceptedSnapshot: null,
                config: createTopologyConfigView(),
                kindFallback: null,
                pending
            })
    };
}

function authorityFingerprintFor(group: GroupSnapshot): string {
    return computeRtcTopologyInputFingerprint({
        group,
        effectiveConfig: createTopologyConfigView().effective,
        kindHysteresisWidths: { meshExitWidth: 0, treeExitWidth: 0 },
        rttReportingDegreeLimit: 5,
        deadLinkReports: []
    });
}

test('formation view reports nothing stale and nothing pending without an accepted layout', async () => {
    const app = createRouteApp({
        group: createGroupSnapshot('room-1', ['owner']),
        topologyQuery: topologyQueryWithPlanned(1),
        readPlannedLayoutFingerprint: () => Promise.resolve(`sha256:${'d'.repeat(64)}`)
    });

    const view = await readFormationView(app);

    assert.equal(view.layoutStale, false);
    assert.equal(view.pending, null);
});

test('formation view latches layoutStale when the planned fingerprint trails the authority', async () => {
    const app = createRouteApp({
        group: withAcceptedLayout(createGroupSnapshot('room-1', ['owner'])),
        topologyQuery: topologyQueryWithPlanned(ACCEPTED_IDENTITY.version),
        readPlannedLayoutFingerprint: () => Promise.resolve(`sha256:${'d'.repeat(64)}`)
    });

    const view = await readFormationView(app);

    assert.equal(view.layoutStale, true);
});

test('formation view clears layoutStale when the group runs on the planned layout the authority matches', async () => {
    const group = withAcceptedLayout(createGroupSnapshot('room-1', ['owner']));
    const app = createRouteApp({
        group,
        topologyQuery: topologyQueryWithPlanned(ACCEPTED_IDENTITY.version),
        readPlannedLayoutFingerprint: async () => authorityFingerprintFor(group)
    });

    const view = await readFormationView(app);

    assert.equal(view.layoutStale, false);
});

test('formation view latches layoutStale while a newer planned layout awaits application', async () => {
    const group = withAcceptedLayout(createGroupSnapshot('room-1', ['owner']));
    const app = createRouteApp({
        group,
        topologyQuery: topologyQueryWithPlanned(ACCEPTED_IDENTITY.version + 1),
        readPlannedLayoutFingerprint: async () => authorityFingerprintFor(group)
    });

    const view = await readFormationView(app);

    assert.equal(view.layoutStale, true);
});

test('formation view reports the condition of the accepted layout it names as the basis', async () => {
    const app = createRouteApp({
        group: withAcceptedLayout(createGroupSnapshot('room-1', ['owner'])),
        topologyQuery: topologyQueryWithPlanned(ACCEPTED_IDENTITY.version)
    });

    const view = await readFormationView(app);

    assert.equal(view.condition, 'active');
    assert.equal(view.remediation, 'none');
    assert.deepEqual(view.coverageBasisLayoutIdentity, ACCEPTED_IDENTITY);
    assert.equal(view.maxFormationAttempts, 1);
});

// The status writer owns the dwell, so `degraded` exists only where a clock
// has observed it. The read publishes the stored condition rather than
// recomputing one it could never reach.
test('formation view publishes the stored condition for the current series', async () => {
    const app = createRouteApp({
        group: withActivationStatus(
            withAcceptedLayout(createGroupSnapshot('room-1', ['owner'])),
            { condition: 'degraded', coverageBasisLayoutIdentity: ACCEPTED_IDENTITY }
        ),
        topologyQuery: topologyQueryWithPlanned(ACCEPTED_IDENTITY.version)
    });

    const view = await readFormationView(app);

    assert.equal(view.condition, 'degraded');
});

// A status whose basis the group has replaced describes a layout it has moved
// past, so publishing it would report coverage of a layout carrying no traffic.
test('formation view ignores a stored condition from a superseded basis', async () => {
    const app = createRouteApp({
        group: withActivationStatus(
            withAcceptedLayout(createGroupSnapshot('room-1', ['owner'])),
            {
                condition: 'degraded',
                coverageBasisLayoutIdentity: { ...ACCEPTED_IDENTITY, version: 99 }
            }
        ),
        topologyQuery: topologyQueryWithPlanned(ACCEPTED_IDENTITY.version)
    });

    const view = await readFormationView(app);

    assert.equal(view.condition, 'active');
});

// Before first activation the basis is the candidate the group is dialing;
// a stage that dials nothing has no basis and claims no coverage.
test('formation view names the dialed candidate as the basis before the first activation', async () => {
    const app = createRouteApp({
        group: withLifecycleState(createGroupSnapshot('room-1', ['owner']), 'connecting'),
        topologyQuery: topologyQueryWithPlanned(4)
    });

    const view = await readFormationView(app);

    assert.equal(view.coverageBasisLayoutIdentity?.version, 4);
    assert.equal(view.condition, 'active');
});

test('formation view names no basis in a stage that dials nothing', async () => {
    const app = createRouteApp({
        group: withLifecycleState(createGroupSnapshot('room-1', ['owner']), 'planned'),
        topologyQuery: topologyQueryWithPlanned(4)
    });

    const view = await readFormationView(app);

    assert.equal(view.coverageBasisLayoutIdentity, null);
    assert.equal(view.condition, 'inactive');
});

// The whole policy-answered surface fails closed together: no manager, no
// budget, no coverage basis, and no claim about replanning.
test('formation view claims nothing the stored policy cannot answer', async () => {
    const app = createRouteApp({
        group: withAcceptedLayout(createGroupSnapshot('room-1', ['owner'])),
        topologyQuery: topologyQueryWithPlanned(ACCEPTED_IDENTITY.version),
        readLifecyclePolicy: () => Promise.resolve({ status: 'corrupt' as const, reason: 'stored policy is not an object' })
    });

    const view = await readFormationView(app);

    assert.equal(view.maxFormationAttempts, null);
    assert.equal(view.coverageBasisLayoutIdentity, null);
    assert.equal(view.condition, 'inactive');
    assert.deepEqual(view.managerPrincipalIds, []);
    // A policy the server cannot read is also a policy its automation cannot
    // replan under, so the stale layout is the application's move.
    assert.equal(view.layoutStale, true);
    assert.equal(view.remediation, 'awaiting-application');
});

test('formation view reports no obligation under an unreadable policy with nothing stale', async () => {
    const app = createRouteApp({
        group: createGroupSnapshot('room-1', ['owner']),
        topologyQuery: topologyQueryWithPlanned(1),
        readLifecyclePolicy: () => Promise.resolve({ status: 'corrupt' as const, reason: 'stored policy is not an object' })
    });

    const view = await readFormationView(app);

    assert.equal(view.layoutStale, false);
    assert.equal(view.remediation, 'none');
});

// A parked series reads failed on the condition axis and hands the next move
// to the application.
test('formation view reports a parked series as failed and awaiting the application', async () => {
    const parked = withLifecycleState(createGroupSnapshot('room-1', ['owner']), 'dormant');
    const app = createRouteApp({
        group: { ...parked, group: { ...parked.group, formationAttemptCount: 1 } },
        topologyQuery: topologyQueryWithPlanned(4)
    });

    const view = await readFormationView(app);

    assert.equal(view.condition, 'failed');
    assert.equal(view.remediation, 'awaiting-application');
});

test('formation view hands a stale layout to the application only under commanded replanning', async () => {
    const group = withAcceptedLayout(createGroupSnapshot('room-1', ['owner']));
    const app = createRouteApp({
        group,
        topologyQuery: topologyQueryWithPlanned(ACCEPTED_IDENTITY.version + 1),
        readPlannedLayoutFingerprint: async () => authorityFingerprintFor(group),
        readLifecyclePolicy: () => Promise.resolve({ status: 'present' as const, policy: commandedReplanningPolicy() })
    });

    const view = await readFormationView(app);

    assert.equal(view.layoutStale, true);
    assert.equal(view.remediation, 'awaiting-application');
});

// The condition must measure the layout the basis names. A held candidate
// runs ahead of the accepted layout, so measuring the planned slot reports a
// number about a layout the group is not carrying traffic on.
test('formation view measures the accepted layout, not the candidate running ahead of it', async () => {
    const groupRef = { ...TEST_SCOPE, groupId: 'room-1' };
    const accepted = layoutWithEdge(groupRef, ACCEPTED_IDENTITY.version, 'session-b');
    const group = withAcceptedLayout(createGroupSnapshot('room-1', ['owner']));
    const app = createRouteApp({
        group,
        topologyQuery: topologyQueryWith(layoutWithEdge(groupRef, ACCEPTED_IDENTITY.version + 1, 'session-c'), accepted),
        topologyPlanning: planningAuthorityWith([rttFor('session-b')]),
        readLifecyclePolicy: () => Promise.resolve({ status: 'present' as const, policy: allOrNothingPolicy() })
    });

    const view = await readFormationView(app);

    assert.deepEqual(view.coverageBasisLayoutIdentity, ACCEPTED_IDENTITY);
    assert.equal(view.condition, 'active');
});

test('formation view reports a partly dialed candidate as initialising', async () => {
    const groupRef = { ...TEST_SCOPE, groupId: 'room-1' };
    const app = createRouteApp({
        group: withLifecycleState(createGroupSnapshot('room-1', ['owner']), 'connecting'),
        topologyQuery: topologyQueryWith(layoutWithEdge(groupRef, 7, 'session-b'), null),
        topologyPlanning: planningAuthorityWith([]),
        readLifecyclePolicy: () => Promise.resolve({ status: 'present' as const, policy: allOrNothingPolicy() })
    });

    const view = await readFormationView(app);

    assert.equal(view.coverageBasisLayoutIdentity?.version, 7);
    assert.equal(view.condition, 'initialising');
});

// A torn-down plan has an empty edge set, which reads as trivially complete;
// the criterion path refuses to petition from one for the same reason.
test('formation view claims no coverage against a torn-down plan', async () => {
    const groupRef = { ...TEST_SCOPE, groupId: 'room-1' };
    const removedLayout: RallarOverlayTopologySnapshot = {
        ...layoutWithEdge(groupRef, 7, 'session-b'),
        state: 'removed'
    };
    const app = createRouteApp({
        group: withLifecycleState(createGroupSnapshot('room-1', ['owner']), 'connecting'),
        topologyQuery: topologyQueryWith(removedLayout, null),
        topologyPlanning: planningAuthorityWith([]),
        readLifecyclePolicy: () => Promise.resolve({ status: 'present' as const, policy: allOrNothingPolicy() })
    });

    const view = await readFormationView(app);

    assert.equal(view.coverageBasisLayoutIdentity, null);
    assert.equal(view.condition, 'inactive');
});

// Without the accepted snapshot loaded there is nothing to measure the named
// basis on, so the surface reports no coverage rather than the wrong layout's.
test('formation view claims no coverage when the accepted layout is not loaded', async () => {
    const groupRef = { ...TEST_SCOPE, groupId: 'room-1' };
    const app = createRouteApp({
        group: withAcceptedLayout(createGroupSnapshot('room-1', ['owner'])),
        topologyQuery: topologyQueryWith(layoutWithEdge(groupRef, ACCEPTED_IDENTITY.version + 1, 'session-c'), null),
        topologyPlanning: planningAuthorityWith([rttFor('session-b')]),
        readLifecyclePolicy: () => Promise.resolve({ status: 'present' as const, policy: allOrNothingPolicy() })
    });

    const view = await readFormationView(app);

    assert.deepEqual(view.coverageBasisLayoutIdentity, ACCEPTED_IDENTITY);
    assert.equal(view.condition, 'inactive');
});

test('formation view carries the queued replan the topology view reports', async () => {
    const app = createRouteApp({
        group: createGroupSnapshot('room-1', ['owner']),
        topologyQuery: topologyQueryWithPlanned(1, { reconfigureQueued: true, dueAtEpochMs: 4_000, generation: 2 })
    });

    const view = await readFormationView(app);

    assert.deepEqual(view.pending, { reconfigureQueued: true, dueAtEpochMs: 4_000, generation: 2 });
});

test('formation view names a parked or commanded replan behind a settled head as the queued remediation', async () => {
    const parked = { reconfigureQueued: true, dueAtEpochMs: 4_500, generation: 1 };
    const commanded = { reconfigureQueued: true, dueAtEpochMs: null, generation: null };
    for (const pending of [parked, commanded]) {
        const app = createRouteApp({
            group: withAcceptedLayout(createGroupSnapshot('room-1', ['owner'])),
            topologyQuery: topologyQueryWithPlanned(ACCEPTED_IDENTITY.version, pending)
        });

        const view = await readFormationView(app);

        assert.deepEqual(view.pending, pending);
        assert.equal(view.remediation, 'replan-queued');
    }
});

test('formation view states the group causal revision it was derived at', async () => {
    const app = createRouteApp({
        group: withCausalRevision(createGroupSnapshot('room-1', ['owner']), { groupRevision: 7, presenceRevision: 3 })
    });

    const view = await readFormationView(app);

    assert.deepEqual(view.causalRevision, { groupRevision: 7, presenceRevision: 3 });
});

test('formation view states the causal revision of the planning snapshot, not the route read', async () => {
    const routeSnapshot = createGroupSnapshot('room-1', ['owner']);
    const planningSnapshot = withCausalRevision(routeSnapshot, { groupRevision: 9, presenceRevision: 4 });
    const app = createRouteApp({
        group: routeSnapshot,
        topologyPlanning: {
            readTopologyPlanningAuthority: () =>
                Promise.resolve({
                    group: planningSnapshot,
                    config: createTopologyConfigView(),
                    kindHysteresisWidths: { meshExitWidth: 0, treeExitWidth: 0 },
                    rttReportingDegreeLimit: 5,
                    rttMeasurements: [],
                    deadLinkReports: [],
                    deadLinkEndSessionIds: [],
                    rttReplanMinimumLayoutAgeMs: 15_000,
                    replanning: 'auto' as const,
                    reshapeBounds: toTopologyReshapeBounds({ status: 'absent' }),
                    nowEpochMs: 123_456
                })
        }
    });

    const view = await readFormationView(app);

    assert.deepEqual(view.causalRevision, { groupRevision: 9, presenceRevision: 4 });
});

test('formation view carries exactly the fields the view declares', async () => {
    const app = createRouteApp({ group: createGroupSnapshot('room-1', ['owner']) });

    const view = await readFormationView(app);

    assert.deepEqual(Object.keys(view).sort(), [
        'causalRevision',
        'condition',
        'coverageBasisLayoutIdentity',
        'establishmentStartedAtEpochMs',
        'formationAttemptCount',
        'formationEpoch',
        'groupRef',
        'heldReshape',
        'lastFormationOutcome',
        'layoutStale',
        'lifecycleState',
        'managerPrincipalIds',
        'maxFormationAttempts',
        'pending',
        'pendingPresenceSummaryWorkCount',
        'readiness',
        'remediation'
    ]);
});

test('formation view counts the room pending presence-summary work after reading the planning snapshot', async () => {
    const reads: string[] = [];
    const countedRefs: GroupRef[] = [];
    const app = createRouteApp({
        group: createGroupSnapshot('room-1', ['owner']),
        topologyPlanning: {
            readTopologyPlanningAuthority: (input) => {
                reads.push('planning-snapshot');
                return readDefaultPlanningAuthority(input);
            }
        },
        readPendingPresenceSummaryWorkCount: (ref) => {
            reads.push('presence-summary-count');
            countedRefs.push(ref);
            return Promise.resolve(2);
        }
    });

    const view = await readFormationView(app);

    assert.equal(view.pendingPresenceSummaryWorkCount, 2);
    assert.deepEqual(countedRefs, [{ ...TEST_SCOPE, groupId: 'room-1' }]);
    assert.deepEqual(reads, ['planning-snapshot', 'presence-summary-count']);
});

test('formation view reports no pending presence-summary work when the room has none queued', async () => {
    const app = createRouteApp({ group: createGroupSnapshot('room-1', ['owner']) });

    const view = await readFormationView(app);

    assert.equal(view.pendingPresenceSummaryWorkCount, 0);
});

const HELD_GATE: TopologyReshapeGateState = {
    gate: { lastPassAtEpochMs: 100_000, consecutiveHeldPasses: 1, heldAtEpochMs: 103_000 },
    wantedReasons: ['kind-change']
};

function reshapeGatesStoring(state: TopologyReshapeGateState | null) {
    return { readTopologyReshapeGate: () => Promise.resolve(state === null ? null : { state, revision: 3 }) };
}

test('formation view states the reshape the gate holds for an active room, from one read of the record', async () => {
    const reads: GroupRef[] = [];
    const app = createRouteApp({
        group: withLifecycleState(createGroupSnapshot('room-1', ['owner']), 'active'),
        reshapeGates: {
            readTopologyReshapeGate: (ref) => {
                reads.push(ref);
                return Promise.resolve({ state: HELD_GATE, revision: 3 });
            }
        }
    });

    const view = await readFormationView(app);

    assert.deepEqual(view.heldReshape, { wantedReasons: ['kind-change'], opensAtEpochMs: 130_000 });
    assert.equal(reads.length, 1);
});

test('formation view reads the gate record before the topology view', async () => {
    const reads: string[] = [];
    const app = createRouteApp({
        group: withLifecycleState(createGroupSnapshot('room-1', ['owner']), 'active'),
        topologyQuery: {
            readTopologyView: (groupRef) => {
                reads.push('topology-view');
                return topologyQueryWith(null, null).readTopologyView(groupRef);
            }
        },
        reshapeGates: {
            readTopologyReshapeGate: () => {
                reads.push('reshape-gate');
                return Promise.resolve({ state: HELD_GATE, revision: 3 });
            }
        }
    });

    await readFormationView(app);

    assert.deepEqual(reads, ['reshape-gate', 'topology-view']);
});

test('formation view states no held reshape outside the stage the gate applies in', async () => {
    for (const lifecycleState of ['dormant', 'forming', 'planned', 'connecting', 'reconfiguring', 'reconnecting'] as const) {
        const app = createRouteApp({
            group: withLifecycleState(createGroupSnapshot('room-1', ['owner']), lifecycleState),
            reshapeGates: reshapeGatesStoring(HELD_GATE)
        });

        assert.equal((await readFormationView(app)).heldReshape, null, lifecycleState);
    }
});

test('formation view states no held reshape for a room that stores no gate or wants nothing', async () => {
    for (const state of [null, { ...HELD_GATE, wantedReasons: [] }]) {
        const app = createRouteApp({
            group: withLifecycleState(createGroupSnapshot('room-1', ['owner']), 'active'),
            reshapeGates: reshapeGatesStoring(state)
        });

        assert.equal((await readFormationView(app)).heldReshape, null);
    }
});

test('formation view does not fail the held reshape closed under an unreadable policy', async () => {
    const app = createRouteApp({
        group: withLifecycleState(createGroupSnapshot('room-1', ['owner']), 'active'),
        readLifecyclePolicy: () => Promise.resolve({ status: 'corrupt' as const, reason: 'Stored policy does not decode' }),
        reshapeGates: reshapeGatesStoring(HELD_GATE)
    });

    const view = await readFormationView(app);

    assert.equal(view.maxFormationAttempts, null);
    assert.deepEqual(view.heldReshape, { wantedReasons: ['kind-change'], opensAtEpochMs: 130_000 });
});

test('formation view opens the gate by the bounds the planning authority read', async () => {
    const group = withLifecycleState(createGroupSnapshot('room-1', ['owner']), 'active');
    const app = createRouteApp({
        group,
        topologyPlanning: {
            readTopologyPlanningAuthority: () =>
                Promise.resolve({
                    group,
                    config: createTopologyConfigView(),
                    kindHysteresisWidths: { meshExitWidth: 0, treeExitWidth: 0 },
                    rttReportingDegreeLimit: 5,
                    rttMeasurements: [],
                    deadLinkReports: [],
                    deadLinkEndSessionIds: [],
                    rttReplanMinimumLayoutAgeMs: 15_000,
                    replanning: 'auto' as const,
                    reshapeBounds: { minIntervalMs: 20_000, maxIntervalMs: 40_000 },
                    nowEpochMs: 123_456
                })
        },
        reshapeGates: reshapeGatesStoring({ ...HELD_GATE, gate: { ...HELD_GATE.gate, consecutiveHeldPasses: 0 } })
    });

    assert.deepEqual((await readFormationView(app)).heldReshape, { wantedReasons: ['kind-change'], opensAtEpochMs: 120_000 });
});

test('formation view fails rather than state no held reshape when the gate record is unreadable', async () => {
    const app = createRouteApp({
        group: withLifecycleState(createGroupSnapshot('room-1', ['owner']), 'active'),
        reshapeGates: {
            readTopologyReshapeGate: () =>
                Promise.reject(
                    new RtcTopologyRepositoryInvariantCorruptionError(
                        groupStateGroupStorageKey({ ...TEST_SCOPE, groupId: 'room-1' }),
                        'Stored RTC topology reshape gate fields are invalid'
                    )
                )
        }
    });

    const response = await app.request(FORMATION_PATH, { headers: { authorization: 'Bearer token' } });

    assert.equal(response.status, 400);
});

test('room guest can read only its active room topology during the guest lease', async () => {
    const { toRoomGuestCredential } = await import('@shared-server/rallar-system/auth/credentials/room-guest-credential.ts');
    const room = { ...TEST_SCOPE, groupId: 'room-1' };
    const credential = await toRoomGuestCredential(room, 'ab'.repeat(32));
    const headers = { authorization: 'Bearer ' + credential.accessToken, 'x-client-id': credential.clientId };
    const snapshot = createGroupSnapshot('room-1', [credential.clientId]);
    const members = snapshot.members.map((member) => ({ ...member, guestLease: { admittedAtEpochMs: 0, expiresAtEpochMs: 9999999999999 } }));
    const app = createRouteApp({ group: { ...snapshot, members }, strictReadAuthorization: true, session: createIssuedSession('ordinary', 'ordinary') });
    assert.equal((await app.request(TOPOLOGY_MUTATION_BASE, { headers })).status, 200);
    assert.equal((await app.request(TOPOLOGY_MUTATION_BASE.replace('room-1', 'unrelated'), { headers })).status, 403);
    assert.equal((await app.request(TOPOLOGY_MUTATION_BASE + '/config', { headers })).status, 403);
    const revoked = createRouteApp({ group: { ...snapshot, members: [] }, strictReadAuthorization: true });
    assert.equal((await revoked.request(TOPOLOGY_MUTATION_BASE, { headers })).status, 403);
});
