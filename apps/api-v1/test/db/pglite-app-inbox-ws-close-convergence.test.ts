import { Temporal } from '@js-temporal/polyfill';
import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { AppOutboxType } from '@shared-server/rallar-system/app-outbox/app-outbox-type.ts';
import { toAuthorisedWsClientConnection } from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';
import { GroupPresenceSummaryWork } from '@shared-server/rallar-system/group-state/presence/group-presence-summary-worker.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { GROUP_PRESENCE_SUMMARY_TOPIC } from '@shared/queuebox/GroupPresenceSummaryEntryContract.ts';
import type { Key } from '@shared/queuebox/ResourceEntry.ts';
import { resourceInboxRetryExpiryAtEpochMs } from '@shared/queuebox/ResourceInboxRetryPolicy.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { RTC_TOPOLOGY_OUTBOX_TOPIC } from '@shared/queuebox/rtc-topology-work-entry-contract.ts';
import {
    pauseNextAuthorisedWsConnectRead,
    pauseNextLifecycleRead
} from '../../../../packages/tests/shared-server/rallar-system/app-inbox/test-support/app-inbox-ws-close-test-harness.ts';
import type { PGliteSql } from '../../src/db/pglite-sql-adapter.ts';
import { createApiV1TestQueueResilience } from '../api-v1-test-queue-resilience.ts';
import { waitForPGliteQueueRow } from './pglite-app-inbox-test-runtime.ts';
import {
    assertPGliteQueuedTypes,
    completePGliteAppInboxRetry,
    createPGliteAppInboxWsCloseHarness,
    type PGliteAppInboxWsCloseHarness
} from './pglite-app-inbox-ws-close-test-harness.ts';
import {
    FUTURE_MS,
    withPGliteSql
} from './pglite-auth-test-harness.ts';

const SCOPE: StateScope = { applicationId: 'ar-eye-hunter', workspaceId: 'default' };

// The number of a test's one ticket, which its connect and its close both carry.
const TICKET_GENERATION_VERSION = 11;

test('PGlite client connect conflicts when close commits after close guard read', async () => {
    await withPGliteSql(async (sql) => {
        const harness = await createPGliteAppInboxWsCloseHarness(sql);
        const generationId = 'pglite-client-interleaved';
        const connectedAtEpochMs = Date.now() - 1_000;
        const connectInput = {
            authSession: harness.authority,
            generationId,
            ticketGenerationVersion: TICKET_GENERATION_VERSION,
            input: { ...SCOPE, connectedAtEpochMs, expiresAtEpochMs: FUTURE_MS }
        } as const;
        const pause = pauseNextAuthorisedWsConnectRead(harness.clientState);
        const connectEntry = await harness.startAuthorisedWsConnect(connectInput);
        const staleConnect = dequeueNext(harness.reader);
        await pause.reached;

        await harness.client.enqueueAuthorisedWsClientDisconnect({
            connection: toAuthorisedWsClientConnection(connectInput),
            generationVersion: TICKET_GENERATION_VERSION,
            disconnectedAtEpochMs: connectedAtEpochMs + 1,
            reason: 'socket-closed'
        });
        await dequeueNext(harness.secondReader);
        pause.resume();
        await staleConnect;

        assert.deepEqual(
            (await harness.clients.readSnapshot({
                ...SCOPE,
                principalId: harness.authority.clientId
            }))?.activeSessions ?? [],
            []
        );
        await completePGliteAppInboxRetry(sql, harness.reader, connectEntry.key);
        assert.deepEqual(
            (await harness.clients.readSnapshot({
                ...SCOPE,
                principalId: harness.authority.clientId
            }))?.activeSessions ?? [],
            []
        );
    });
});

test('PGlite group connect conflicts when cleanup commits after lifecycle read', async () => {
    await withPGliteSql(async (sql) => {
        const harness = await createPGliteAppInboxWsCloseHarness(sql);
        const groupId = 'pglite-group-interleaved';
        await createRoom(harness, groupId, sql);
        const wsGenerationId = 'pglite-group-ws-interleaved';
        const wsStartedAtEpochMs = Date.now() - 900;
        const presenceGenerationId = crypto.randomUUID();
        const pause = pauseNextLifecycleRead(harness.groupState);
        const pending = harness.group.writeAuthenticatedGroupEntryUntilCompletion({
            type: AppInboxType.GROUP_PRESENCE_CONNECT,
            traceId: 'trace-ws-close-fixture',
            resourceId: `presence-${presenceGenerationId}`,
            contextId: `${SCOPE.applicationId}:${SCOPE.workspaceId}:${groupId}`,
            senderId: harness.authority.clientId,
            data: {
                scope: SCOPE,
                groupId,
                sessionId: harness.authority.sessionId,
                request: {
                    principalId: harness.authority.clientId,
                    generationId: presenceGenerationId,
                    connectionGenerationId: wsGenerationId,
                    publicationKey: null,
                    connectedAtEpochMs: wsStartedAtEpochMs - 50,
                    lastHeartbeatAtEpochMs: wsStartedAtEpochMs - 50,
                    expiresAtEpochMs: FUTURE_MS,
                    actorPrincipalId: harness.authority.clientId,
                    actorSessionId: harness.authority.sessionId,
                    requestId: `presence-${presenceGenerationId}`
                }
            }
        }, harness.authority);
        const connectKey = await waitForTypeKey(sql, AppInboxType.GROUP_PRESENCE_CONNECT);
        const staleConnect = dequeueNext(harness.reader);
        await pause.reached;

        await harness.group.enqueueGroupSessionCleanup({
            connection: toAuthorisedWsClientConnection({
                authSession: harness.authority,
                generationId: wsGenerationId,
                input: { ...SCOPE, connectedAtEpochMs: wsStartedAtEpochMs }
            }),
            disconnectedAtEpochMs: wsStartedAtEpochMs + 1,
            reason: 'socket-closed'
        });
        await dequeueNext(harness.secondReader);
        pause.resume();
        await staleConnect;

        assert.deepEqual(
            (await harness.groups.readSnapshot({ ...SCOPE, groupId }))
                ?.activeSessions ?? [],
            []
        );
        await completePGliteAppInboxRetry(sql, harness.reader, connectKey);
        assert.ok((await pending).right);
        assert.deepEqual(
            (await harness.groups.readSnapshot({ ...SCOPE, groupId }))
                ?.activeSessions ?? [],
            []
        );
    });
});

test('PGlite group presence completion can precede its causal summary revision', async () => {
    await withPGliteSql(async (sql) => {
        const harness = await createPGliteAppInboxWsCloseHarness(sql);
        const groupId = 'pglite-delayed-presence-summary';
        const groupRef = { ...SCOPE, groupId };
        const outboxReader = new OutboxQueueReader(new PSqlQueueBox(harness.resourceInbox, Temporal.Now.instant));
        const summaryWork = new GroupPresenceSummaryWork({
            now: Date.now,
            outboxQueueReader: outboxReader,
            recomputeDebounceMs: 0,
            recomputeMaxWaitMs: 0,
            runtimeRepository: harness.runtime,
            database: sql,
            serviceId: 'pglite-close-test',
            senderPeerId: 'ws-server'
        });
        outboxReader.onOutboxMessageDo(AppOutboxType.GROUP_PRESENCE_SUMMARY, {
            onMessage: async (message, entry) => await summaryWork.writeReservedEntry(message, entry)
        }, [GROUP_PRESENCE_SUMMARY_TOPIC]);
        outboxReader.onOutboxMessageDo(AppOutboxType.RTC_TOPOLOGY_RECOMPUTE, {
            onMessage: () => Promise.resolve()
        }, [RTC_TOPOLOGY_OUTBOX_TOPIC]);

        await createRoom(harness, groupId, sql);
        await dequeueNextOutbox(outboxReader);
        const beforeConnect = await harness.groups.readSnapshot(groupRef);
        assert.ok(beforeConnect);
        assert.equal(beforeConnect.onlineMemberCount, 0);

        const generationId = crypto.randomUUID();
        const connectedAtEpochMs = Date.now() - 100;
        const pending = harness.group.writeAuthenticatedGroupEntryUntilCompletion({
            type: AppInboxType.GROUP_PRESENCE_CONNECT,
            traceId: 'trace-ws-close-fixture',
            resourceId: `presence-${generationId}`,
            contextId: `${SCOPE.applicationId}:${SCOPE.workspaceId}:${groupId}`,
            senderId: harness.authority.clientId,
            data: {
                scope: SCOPE,
                groupId,
                sessionId: harness.authority.sessionId,
                request: {
                    principalId: harness.authority.clientId,
                    generationId,
                    connectionGenerationId: 'pglite-summary-ws-generation',
                    publicationKey: null,
                    connectedAtEpochMs,
                    lastHeartbeatAtEpochMs: connectedAtEpochMs,
                    expiresAtEpochMs: FUTURE_MS,
                    actorPrincipalId: harness.authority.clientId,
                    actorSessionId: harness.authority.sessionId,
                    requestId: `presence-${generationId}`
                }
            }
        }, harness.authority);
        await waitForPGliteQueueRow(sql, 'APP_INBOX', 'NEW');
        await dequeueNext(harness.reader);
        assert.ok((await pending).right);
        const [queuedSummary] = await sql<{ count: string | number; }[]>`
      select count(*) as count from resource_inbox
      where ri_type_id = 'APP_OUTBOX'
        and ri_topic_id = ${GROUP_PRESENCE_SUMMARY_TOPIC}
        and ri_status = 'NEW'
    `;
        assert.equal(Number(queuedSummary?.count ?? 0), 1);

        const whileSummaryQueued = await harness.groups.readSnapshot(groupRef);
        assert.ok(whileSummaryQueued);
        assert.equal(whileSummaryQueued.onlineMemberCount, 0);
        assert.deepEqual(whileSummaryQueued.causalRevision, beforeConnect.causalRevision);

        await dequeueNextOutbox(outboxReader);
        const afterSummary = await harness.groups.readSnapshot(groupRef);
        assert.ok(afterSummary);
        assert.equal(afterSummary.onlineMemberCount, 1);
        assert.equal(
            afterSummary.causalRevision.presenceRevision,
            beforeConnect.causalRevision.presenceRevision + 1
        );
    });
});

test('PGlite client close tombstone suppresses a delayed AppInbox connect row', async () => {
    await withPGliteSql(async (sql) => {
        const harness = await createPGliteAppInboxWsCloseHarness(sql);
        const generationId = 'pglite-client-close-first';
        const connectedAtEpochMs = Date.now() - 1_000;
        const connectInput = {
            authSession: harness.authority,
            generationId,
            ticketGenerationVersion: TICKET_GENERATION_VERSION,
            input: { ...SCOPE, connectedAtEpochMs, expiresAtEpochMs: FUTURE_MS }
        } as const;

        const connectEntry = await harness.startAuthorisedWsConnect(connectInput);
        await delay(sql, connectEntry.key);
        await harness.client.enqueueAuthorisedWsClientDisconnect({
            connection: toAuthorisedWsClientConnection(connectInput),
            generationVersion: TICKET_GENERATION_VERSION,
            disconnectedAtEpochMs: connectedAtEpochMs + 1,
            reason: 'socket-closed'
        });
        await dequeueNext(harness.reader);
        await release(sql, connectEntry.key);
        await dequeueNext(harness.reader);

        const snapshot = await harness.clients.readSnapshot({
            ...SCOPE,
            principalId: harness.authority.clientId
        });
        assert.equal(snapshot?.isOnline ?? false, false);
        assert.deepEqual(snapshot?.activeSessions ?? [], []);
        await assertPGliteQueuedTypes(sql, [
            AppInboxType.CLIENT_AUTHORISED_WS_CONNECT,
            AppInboxType.CLIENT_AUTHORISED_WS_DISCONNECT
        ]);
    });
});

test('PGlite group cleanup tombstone suppresses a delayed presence connect row', async () => {
    await withPGliteSql(async (sql) => {
        const harness = await createPGliteAppInboxWsCloseHarness(sql);
        const groupId = 'pglite-cleanup-first';
        await createRoom(harness, groupId, sql);
        const wsGenerationId = 'pglite-ws-generation-close-first';
        const wsStartedAtEpochMs = Date.now() - 900;
        const presenceGenerationId = crypto.randomUUID();
        const presenceConnectedAtEpochMs = wsStartedAtEpochMs - 50;
        const pending = harness.group.writeAuthenticatedGroupEntryUntilCompletion({
            type: AppInboxType.GROUP_PRESENCE_CONNECT,
            traceId: 'trace-ws-close-fixture',
            resourceId: `presence-${presenceGenerationId}`,
            contextId: `${SCOPE.applicationId}:${SCOPE.workspaceId}:${groupId}`,
            senderId: harness.authority.clientId,
            data: {
                scope: SCOPE,
                groupId,
                sessionId: harness.authority.sessionId,
                request: {
                    principalId: harness.authority.clientId,
                    generationId: presenceGenerationId,
                    connectionGenerationId: wsGenerationId,
                    publicationKey: null,
                    connectedAtEpochMs: presenceConnectedAtEpochMs,
                    lastHeartbeatAtEpochMs: presenceConnectedAtEpochMs,
                    expiresAtEpochMs: FUTURE_MS,
                    actorPrincipalId: harness.authority.clientId,
                    actorSessionId: harness.authority.sessionId,
                    requestId: `presence-${presenceGenerationId}`
                }
            }
        }, harness.authority);
        const connectKey = await waitForTypeKey(sql, AppInboxType.GROUP_PRESENCE_CONNECT);
        await delay(sql, connectKey);
        assert.equal(
            await harness.group.enqueueGroupSessionCleanup({
                connection: toAuthorisedWsClientConnection({
                    authSession: harness.authority,
                    generationId: wsGenerationId,
                    input: { ...SCOPE, connectedAtEpochMs: wsStartedAtEpochMs }
                }),
                disconnectedAtEpochMs: wsStartedAtEpochMs + 1,
                reason: 'socket-closed'
            }),
            1
        );
        await dequeueNext(harness.reader);
        await release(sql, connectKey);
        await dequeueNext(harness.reader);
        assert.ok((await pending).right);

        const snapshot = await harness.groups.readSnapshot({ ...SCOPE, groupId });
        assert.deepEqual(snapshot?.activeSessions ?? [], []);
        await assertPGliteQueuedTypes(sql, [
            AppInboxType.GROUP_PRESENCE_CONNECT,
            AppInboxType.GROUP_PRESENCE_SESSION_CLEANUP
        ]);
    });
});

test('PGlite lost-close group guard has bounded physical expiry before cleanup', async () => {
    await withPGliteSql(async (sql) => {
        const harness = await createPGliteAppInboxWsCloseHarness(sql);
        const groupId = 'pglite-independent-presence';
        await createRoom(harness, groupId, sql);
        const wsStartedAtEpochMs = Date.now() - 500;
        const wsGenerationId = 'pglite-lost-close-ws-generation';
        const presenceGenerationId = crypto.randomUUID();
        const pending = harness.group.writeAuthenticatedGroupEntryUntilCompletion({
            type: AppInboxType.GROUP_PRESENCE_CONNECT,
            traceId: 'trace-ws-close-fixture',
            resourceId: `presence-${presenceGenerationId}`,
            contextId: `${SCOPE.applicationId}:${SCOPE.workspaceId}:${groupId}`,
            senderId: harness.authority.clientId,
            data: {
                scope: SCOPE,
                groupId,
                sessionId: harness.authority.sessionId,
                request: {
                    principalId: harness.authority.clientId,
                    generationId: presenceGenerationId,
                    connectionGenerationId: wsGenerationId,
                    publicationKey: null,
                    connectedAtEpochMs: wsStartedAtEpochMs - 50,
                    lastHeartbeatAtEpochMs: wsStartedAtEpochMs - 50,
                    expiresAtEpochMs: FUTURE_MS,
                    actorPrincipalId: harness.authority.clientId,
                    actorSessionId: harness.authority.sessionId,
                    requestId: `presence-${presenceGenerationId}`
                }
            }
        }, harness.authority);
        await waitForPGliteQueueRow(sql, 'APP_INBOX', 'NEW');
        await dequeueNext(harness.reader);
        assert.ok((await pending).right);
        assert.equal(
            (await harness.groups.listAllPresenceSessions()).filter((session) => session.groupId === groupId && session.disconnectedAtEpochMs === null).length,
            1
        );
        const lifecycle = await harness.groupState.sessionGenerationLifecycle.read({
            scope: {
                kind: 'group',
                ...SCOPE,
                principalId: harness.authority.clientId
            },
            sessionId: harness.authority.sessionId
        });
        const expectedExpiry = resourceInboxRetryExpiryAtEpochMs(wsStartedAtEpochMs - 50);
        assert.equal(lifecycle.state?.status, 'open');
        assert.equal(lifecycle.state?.expireAtEpochMs, expectedExpiry);
        assert.equal(lifecycle.persistedExpireAtEpochMs, expectedExpiry);
        assert.ok(expectedExpiry < FUTURE_MS);

        await harness.group.enqueueGroupSessionCleanup({
            connection: toAuthorisedWsClientConnection({
                authSession: harness.authority,
                generationId: wsGenerationId,
                input: { ...SCOPE, connectedAtEpochMs: wsStartedAtEpochMs }
            }),
            disconnectedAtEpochMs: wsStartedAtEpochMs + 100,
            reason: 'socket-closed'
        });
        await dequeueNext(harness.reader);

        assert.deepEqual(
            (await harness.groups.listAllPresenceSessions()).filter((session) => session.groupId === groupId && session.disconnectedAtEpochMs === null),
            []
        );
        const closed = await harness.groupState.sessionGenerationLifecycle.read(lifecycle.identity);
        const expectedCloseExpiry = resourceInboxRetryExpiryAtEpochMs(wsStartedAtEpochMs + 100);
        assert.equal(closed.state?.status, 'closed');
        assert.equal(closed.state?.expireAtEpochMs, expectedCloseExpiry);
        assert.equal(closed.persistedExpireAtEpochMs, expectedCloseExpiry);
    });
});

test('PGlite cleanup of another socket generation leaves the presence its own socket owns', async () => {
    await withPGliteSql(async (sql) => {
        const harness = await createPGliteAppInboxWsCloseHarness(sql);
        const groupId = 'pglite-other-socket-presence';
        await createRoom(harness, groupId, sql);
        const wsStartedAtEpochMs = Date.now() - 500;
        const presenceGenerationId = crypto.randomUUID();
        const pending = harness.group.writeAuthenticatedGroupEntryUntilCompletion({
            type: AppInboxType.GROUP_PRESENCE_CONNECT,
            traceId: 'trace-ws-close-fixture',
            resourceId: `presence-${presenceGenerationId}`,
            contextId: `${SCOPE.applicationId}:${SCOPE.workspaceId}:${groupId}`,
            senderId: harness.authority.clientId,
            data: {
                scope: SCOPE,
                groupId,
                sessionId: harness.authority.sessionId,
                request: {
                    principalId: harness.authority.clientId,
                    generationId: presenceGenerationId,
                    connectionGenerationId: 'pglite-reconnected-ws-generation',
                    publicationKey: null,
                    connectedAtEpochMs: wsStartedAtEpochMs - 50,
                    lastHeartbeatAtEpochMs: wsStartedAtEpochMs - 50,
                    expiresAtEpochMs: FUTURE_MS,
                    actorPrincipalId: harness.authority.clientId,
                    actorSessionId: harness.authority.sessionId,
                    requestId: `presence-${presenceGenerationId}`
                }
            }
        }, harness.authority);
        await waitForPGliteQueueRow(sql, 'APP_INBOX', 'NEW');
        await dequeueNext(harness.reader);
        assert.ok((await pending).right);

        await harness.group.enqueueGroupSessionCleanup({
            connection: toAuthorisedWsClientConnection({
                authSession: harness.authority,
                generationId: 'pglite-closed-ws-generation',
                input: { ...SCOPE, connectedAtEpochMs: wsStartedAtEpochMs }
            }),
            disconnectedAtEpochMs: wsStartedAtEpochMs + 100,
            reason: 'socket-closed'
        });
        await dequeueNext(harness.reader);

        assert.deepEqual(
            (await harness.groups.listAllPresenceSessions())
                .filter((session) => session.groupId === groupId && session.disconnectedAtEpochMs === null)
                .map((session) => session.connectionGenerationId),
            ['pglite-reconnected-ws-generation']
        );
    });
});

async function createRoom(
    harness: PGliteAppInboxWsCloseHarness,
    groupId: string,
    sql: PGliteSql
): Promise<void> {
    const pending = harness.group.writeAuthenticatedGroupEntryUntilCompletion({
        type: AppInboxType.GROUP_CREATE,
        traceId: 'trace-ws-close-fixture',
        resourceId: `create-${groupId}`,
        contextId: `${SCOPE.applicationId}:${SCOPE.workspaceId}:${groupId}`,
        senderId: harness.authority.clientId,
        data: {
            scope: SCOPE,
            request: {
                groupId,
                displayName: groupId,
                kind: 'room',
                joinMode: 'open',
                createdByPrincipalId: harness.authority.clientId,
                actorPrincipalId: harness.authority.clientId,
                actorSessionId: harness.authority.sessionId,
                requestId: `create-${groupId}`
            }
        }
    }, harness.authority);
    await waitForPGliteQueueRow(sql, 'APP_INBOX', 'NEW');
    await dequeueNext(harness.reader);
    assert.ok((await pending).right);
}

async function dequeueNext(reader: InboxQueueReader): Promise<void> {
    await reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createApiV1TestQueueResilience());
}

async function dequeueNextOutbox(reader: OutboxQueueReader): Promise<void> {
    await reader.dequeueOutbox(OutboxQueueReader.OUTBOX_DEQUEUE_TYPES, createApiV1TestQueueResilience());
}

async function waitForTypeKey(sql: PGliteSql, type: AppInboxType): Promise<Key> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
        const [row] = await sql<{
            topic_id: string;
            resource_id: string;
            context_id: string;
        }[]>`
      select ri_topic_id as topic_id, ri_resource_id as resource_id,
             fk_ext_bank_id as context_id
      from resource_inbox
      where ri_type_id = 'APP_INBOX' and ri_status = 'NEW'
        and ri_resource like ${`%${type}%`}
      order by ri_row_id
      limit 1
    `;
        if (row) {
            return {
                topicId: row.topic_id,
                resourceId: row.resource_id,
                contextId: row.context_id
            };
        }
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
    throw new Error(`Timed out waiting for ${type}`);
}

async function delay(sql: PGliteSql, key: Key): Promise<void> {
    await sql`
    update resource_inbox
    set ri_status = 'RETRY', next_ts = timestamp '9999-01-01 00:00:00',
        start_ts = null, end_ts = null
    where ri_topic_id = ${key.topicId} and ri_resource_id = ${key.resourceId}
      and fk_ext_bank_id = ${key.contextId}
  `;
}

async function release(sql: PGliteSql, key: Key): Promise<void> {
    await sql`
    update resource_inbox
    set ri_status = 'NEW', next_ts = null, start_ts = null, end_ts = null
    where ri_topic_id = ${key.topicId} and ri_resource_id = ${key.resourceId}
      and fk_ext_bank_id = ${key.contextId}
  `;
}
