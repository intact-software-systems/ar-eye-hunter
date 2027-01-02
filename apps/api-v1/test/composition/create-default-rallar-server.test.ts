import { Temporal } from '@js-temporal/polyfill';
import { spyOn, test } from 'bun:test';
import assert from 'node:assert/strict';

import { newALRoute, newALUntargetedMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics, type AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { ROOM_MOVE_LIST_HOST_TOPIC } from '@shared/api/room-move-lists/room-move-list-host-topic.ts';
import { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import { DEFAULT_RESOURCE_INBOX_RETRY_POLICY } from '@shared/queuebox/ResourceInboxRetryPolicy.ts';
import { CircuitBreakerPolicy } from '@shared/resilience/circuit-breaker.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import defaults from '../../resources/configuration/defaults-config.json' with { type: 'json' };
import { createDefaultRallarServer } from '../../src/composition/create-default-rallar-server.ts';
import { decodeApiV1Configuration } from '../../src/configuration/decode-api-v1-configuration.ts';
import { readApiV1ConfigurationEnvironment } from '../../src/configuration/read-api-v1-configuration-environment.ts';
import type { PGliteSql } from '../../src/db/pglite-sql-adapter.ts';
import { validDecodeApiV1ConfigurationInput } from '../configuration/api-v1-configuration-test-fixture.ts';
import { createApiV1TestPGliteDatabaseLifecycle } from '../db/api-v1-test-pglite-database.ts';
import {
    createPGliteTracedRallarServer,
    issueTracedTestSession,
    preparePGliteTracedRallarServer,
    writeTracedRequest,
    type PGliteTracedRallarServer
} from '../db/pglite-traced-rallar-test-runtime.ts';
import { waitFor, waitUntil } from '../wait-for.ts';

const DELTA_GROUP_REF: GroupRef = { applicationId: 'rallar-server', workspaceId: 'default', groupId: 'delta-sender-room' };
const DELTA_GROUP_PATH = `/api/state/apps/${DELTA_GROUP_REF.applicationId}/workspaces/${DELTA_GROUP_REF.workspaceId}/groups`;

interface GroupDeltaRow {
    readonly senderId: string;
    readonly ack: string | null;
}

test('default server constructs the complete runtime from explicit operational configuration', async () => {
    const databaseLifecycle = await createApiV1TestPGliteDatabaseLifecycle();
    try {
        const server = await createDefaultRallarServer({
            configuration: decodeApiV1Configuration(validDecodeApiV1ConfigurationInput()),
            databaseLifecycle,
            ws: {
                allowImplicitUserTopics: false,
                defaultFanout: 'live-only'
            }
        });

        assert.ok(server.runtime.authSessionRepository);
        assert.ok(server.runtime.groupStateService);
        assert.ok(server.runtime.backgroundTasks);
        server.installSystemTopics().installWebSocketLifecycle();
        await server.runtime.readiness;
        await server.runtime.backgroundTasks.stop();
    }
    finally {
        await databaseLifecycle.close();
    }
});

test('default server asks its database lifecycle at every heartbeat whether the database is reachable', async () => {
    const databaseLifecycle = await createApiV1TestPGliteDatabaseLifecycle();
    let questionCount = 0;
    try {
        const server = await createDefaultRallarServer({
            configuration: decodeApiV1Configuration({
                ...validDecodeApiV1ConfigurationInput(),
                defaultsSource: {
                    ...defaults,
                    topology: { ...defaults.topology, delivery: { ...defaults.topology.delivery, heartbeatIntervalMs: 100 } }
                }
            }),
            databaseLifecycle: {
                ...databaseLifecycle,
                isReachable: async () => {
                    questionCount += 1;
                    return true;
                }
            }
        });
        await server.runtime.readiness;

        await waitUntil('two heartbeats to ask', () => questionCount >= 2);
        await server.runtime.backgroundTasks.stop();
    }
    finally {
        await databaseLifecycle.close();
    }
});

test('/api/config states the WS topic policy as declared when the request is answered, not when the server was composed', async () => {
    const server = await createPGliteTracedRallarServer(
        readApiV1ConfigurationEnvironment({
            RALLAR_GRANTED_WS_TOPICS_JSON: '[{"topicId":"room.bb-granted-feed","fanout":"outbox","serverProducerIds":[]}]',
            RALLAR_ROOM_SCOPED_WS_TOPICS_JSON: '[{"topicId":"app.room-scoped-feed","fanout":"none"}]'
        }).environmentSource
    );
    try {
        server.rallar.ws.defineTopic({ topicId: 'app.declared-late', participation: 'members', fanout: 'none' });

        const { wsTopicPolicy } = await (await server.app.request('/api/config')).json();

        assert.deepEqual(wsTopicPolicy, server.rallar.ws.getTopicPolicy());
        assert.equal(wsTopicPolicy.maxPayloadBytes, 65_536);
        assert.deepEqual(
            wsTopicPolicy.topics.filter(({ topicId }: { topicId: string; }) => !topicId.endsWith('.crdt') && topicId !== ROOM_MOVE_LIST_HOST_TOPIC),
            [
                { topicId: 'room.bb-granted-feed', participation: 'granted', scope: 'room', fanout: 'outbox' },
                { topicId: 'app.room-scoped-feed', participation: 'members', scope: 'room', fanout: 'none' },
                { topicId: 'app.declared-late', participation: 'members', fanout: 'none' }
            ]
        );
    }
    finally {
        await server.stop();
    }
});

// A receiver acknowledges the peer that sent a delta, and the server counts only an ACK addressed to its WS service.
test('default server sends every group-state delta from its WS service peer, receiver-receipted', async () => {
    const server = await createPGliteTracedRallarServer();
    try {
        await writeGroupWithPresence(server);
        const deltas = await waitFor('the group and its presence to write group-state deltas', () => readGroupDeltaRows(server.sql));

        assert.deepEqual(
            deltas.filter((row) => row.senderId !== server.rallar.runtime.wsQBoxServerService.name || row.ack !== 'receiver'),
            []
        );
    }
    finally {
        await server.stop();
    }
});

test('default server rolls the dice of a room move from the cryptographic random source', async () => {
    const server = await createPGliteTracedRallarServer();
    const words = [5, 0, 99];
    const getRandomValues = crypto.getRandomValues.bind(crypto);
    const randomSource = spyOn(crypto, 'getRandomValues').mockImplementation(<Target extends ArrayBufferView | null>(array: Target): Target => {
        if (array instanceof Uint32Array && words.length > 0) {
            array[0] = words.shift()!;
            return array;
        }
        return getRandomValues(array);
    });
    try {
        const player = await writeGroupWithPresence(server);
        const change = async (requestId: string, body: RoomMoveListChange): Promise<RoomMoveListChange.Outcome> => {
            const response = await server.app.request(`${DELTA_GROUP_PATH}/${DELTA_GROUP_REF.groupId}/move-list/requests/${requestId}`, {
                method: 'POST',
                headers: { authorization: `Bearer ${player.accessToken}`, 'x-client-id': player.clientId },
                body: JSON.stringify(body)
            });
            return await response.json();
        };
        await change('composed-roll-open-0001', { action: 'open', listId: 'list-1', rulesId: 'rules@1' });

        const roll = { dice: 3, sides: 100 };
        const outcome = await change('composed-roll-append-0001', { action: 'append', listId: 'list-1', expectedNumber: 1, value: 'go', roll });

        assert.ok(outcome.status === 'appended');
        assert.deepEqual(outcome.move.rolled, [6, 1, 100]);
    }
    finally {
        randomSource.mockRestore();
        await server.stop();
    }
});

test('the admin realtime read reports an outbox row of the composed reader that failed its last attempt, by type', async () => {
    // Started only after the one pass below, so that pass is the row's only attempt; a FAILED row is never claimed again.
    const server = await preparePGliteTracedRallarServer({});
    try {
        const reader = server.rallar.runtime.outboxQueueReader;
        reader.onOutboxMessageDo(EXHAUSTING_TYPE, {
            onMessage: async () => {
                throw new Error('Delivery temporarily unavailable');
            }
        }, ['app-outbox.exhausting']);
        server.rallar.mountRest(server.app);
        await reader.enqueueIfAbsent(newALUntargetedMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'api-v1',
            route: newALRoute('app-outbox.exhausting', 'test-scope', 'exhausting'),
            typeId: EXHAUSTING_TYPE,
            resource: {},
            options: { ttlMs: 300_000 }
        }));
        await reader.dequeueOutbox(OutboxQueueReader.OUTBOX_DEQUEUE_TYPES, createSingleAttemptResilience());
        server.rallar.start();
        const admin = await issueTracedTestSession(server.rallar.runtime, 'admin');

        const response = await server.app.request('/api/admin/operations/realtime', {
            headers: { authorization: `Bearer ${admin.accessToken}`, 'x-client-id': admin.clientId }
        });

        assert.equal(response.status, 200);
        assert.deepEqual((await response.json()).appOutbox, {
            exhaustedRowsByType: { [EXHAUSTING_TYPE]: 1 },
            processLocal: true
        });
    }
    finally {
        await server.stop();
    }
});

test('the admin realtime read reports the room publications admitted to no recipient and the unicasts refused on a lapsed lease', async () => {
    const server = await createPGliteTracedRallarServer();
    try {
        server.rallar.runtime.groupFormationMetrics.wsDelivery({ kind: 'room-publication-no-recipient' });
        server.rallar.runtime.groupFormationMetrics.wsDelivery({ kind: 'unicast-refused-lease-lapsed' });
        server.rallar.runtime.groupFormationMetrics.wsDelivery({ kind: 'unicast-refused-lease-lapsed' });
        const admin = await issueTracedTestSession(server.rallar.runtime, 'admin');

        const response = await server.app.request('/api/admin/operations/realtime', {
            headers: { authorization: `Bearer ${admin.accessToken}`, 'x-client-id': admin.clientId }
        });

        assert.equal(response.status, 200);
        const { metrics } = (await response.json()).groupFormation;
        assert.equal(metrics.wsRoomPublicationNoRecipientCount, 1);
        assert.equal(metrics.wsUnicastRefusedLeaseLapsedCount, 2);
    }
    finally {
        await server.stop();
    }
});

const EXHAUSTING_TYPE = 'test.exhausting-work';

/** The server's own outbox policy allows 20 attempts over minutes; this pass's own policy makes its attempt the last. */
function createSingleAttemptResilience(): ResourceInboxResilience {
    const duration = Temporal.Duration.from({ seconds: 10 });
    return ResourceInboxResilience.create({
        circuitBreakerPolicy: new CircuitBreakerPolicy(10, duration, duration, duration),
        retryPolicy: { ...DEFAULT_RESOURCE_INBOX_RETRY_POLICY, maxAttempts: 1 },
        reservationLeaseMs: ResourceInboxResilience.DEFAULT_RESERVATION_LEASE_MS,
        isServerFailure: () => true
    });
}

async function writeGroupWithPresence(server: PGliteTracedRallarServer): Promise<AuthSession> {
    const owner = await issueTracedTestSession(server.rallar.runtime, 'owner');
    await writeTracedRequest(server.app, owner, {
        path: `${DELTA_GROUP_PATH}/requests/delta-sender-group-create`,
        method: 'POST',
        traceId: 'trace-delta-sender-create',
        body: {
            groupId: DELTA_GROUP_REF.groupId,
            displayName: DELTA_GROUP_REF.groupId,
            kind: 'room',
            joinMode: 'open',
            createdByPrincipalId: owner.clientId
        }
    });
    await writeTracedRequest(server.app, owner, {
        path: `${DELTA_GROUP_PATH}/${DELTA_GROUP_REF.groupId}/sessions/${owner.sessionId}/requests/delta-sender-presence-connect`,
        method: 'PUT',
        traceId: 'trace-delta-sender-presence',
        body: {
            principalId: owner.clientId,
            generationId: 'delta-sender-generation',
            connectionGenerationId: 'delta-sender-generation',
            publicationKey: null
        }
    });
    return owner;
}

async function readGroupDeltaRows(sql: PGliteSql): Promise<readonly GroupDeltaRow[] | undefined> {
    const rows = await sql<GroupDeltaRow[]>`
        select ri_resource::jsonb #>> '{id,senderId}' as "senderId",
               ri_resource::jsonb #>> '{delivery,ack}' as ack
        from resource_inbox
        where ri_type_id = 'WS_OUTBOX' and ri_resource::jsonb #>> '{payload,typeId}' = ${AppTopics.groupStateEvent}
    `;
    return rows.length > 0 ? rows : undefined;
}
