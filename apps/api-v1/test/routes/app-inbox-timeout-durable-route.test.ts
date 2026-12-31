import { test } from 'bun:test';
import type { Hono } from 'hono';
import assert from 'node:assert/strict';
import { TEST_STATE_EVENT_RETENTION_LIMITS } from '../../../../packages/tests/shared-server/rallar-system/state-events/retention/test-state-event-retention-limits.ts';

import type { ResourceInboxStatusAndAttempts } from '@shared-server/queuebox/postgres/resource-inbox-row-codec.ts';
import type { AppInboxEntryRepository } from '@shared-server/rallar-system/app-inbox/app-inbox-persistence-ports.ts';
import { CLIENT_STATE_APP_INBOX_TOPIC } from '@shared-server/rallar-system/app-inbox/app-inbox-topics.ts';
import { createAppInboxClientRuntime } from '@shared-server/rallar-system/app-inbox/client/create-app-inbox-client-runtime.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import {
    EntityStatus,
    isExpiredResourceEntry,
    type Key,
    type ResourceEntry
} from '@shared/queuebox/ResourceEntry.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import * as clientStateRoutes from '../../src/routes/client-state-routes.ts';
import { createTracedApiTestApp } from '../services/create-traced-api-test-app.ts';

test('HTTP wait timeout leaves its durable AppInbox row eligible', async () => {
    const queue = new DurableTimeoutQueue();
    const service = createAppInboxClientRuntime({
        inboxQueueReader: new InboxQueueReader(queue, { newLaneConcurrency: 1 }),
        resourceInboxRepository: queue,
        resourceInboxResultsRepository: {
            replace: (entry) => Promise.resolve(entry),
            findByKey: () => Promise.resolve(undefined)
        },
        serviceId: 'server-12345678',
        defaultTopicId: CLIENT_STATE_APP_INBOX_TOPIC,
        options: {
            waitMaxElapsedMsecs: 0,
            waitRetryIntervalMsecs: 0,
            waitMaxRetryIntervalMsecs: 0,
            waitJitterRatio: 0
        }
    }).commandClient;
    let directMutationFallbacks = 0;
    const app = createTracedApiTestApp();
    clientStateRoutes.registerClientStateRoutes(app, {
        strictReadAuthorization: false,
        nowEpochMs: Date.now,
        stateEventRetention: TEST_STATE_EVENT_RETENTION_LIMITS,
        requireApiAuthSession: () =>
            Promise.resolve({
                clientId: 'alice',
                accessToken: 'token',
                username: 'alice',
                sessionId: 'alice-session',
                issuedAtEpochMs: 1,
                expiresAtEpochMs: 60_000
            }),
        clientStateService: {
            listSnapshots: () => Promise.resolve([]),
            readSnapshot: () => Promise.resolve(undefined),
            readPresenceSnapshot: () => Promise.resolve(undefined),
            listEvents: () => Promise.resolve([]),
            listRecentEvents: () => Promise.resolve([]),
            listEventPage: () => Promise.resolve({ events: [], hasMore: false })
        },
        hydrateStateSyncSnapshotCaches: () =>
            Promise.resolve({
                clientSnapshotCount: 0,
                groupSnapshotCount: 0
            }),
        readClientSnapshot: () => Promise.resolve({ status: 'not-found', source: 'durable' }),
        writeClientAppInbox: async (input) => {
            return await service.enqueueAndWaitForResult(
                input,
                () => {
                    directMutationFallbacks += 1;
                    throw new Error('Unexpected direct mutation fallback');
                }
            );
        }
    });

    const response = await app.request(
        '/api/state/apps/app-1/workspaces/workspace-1/clients/alice/principal/requests/' +
            'TimeoutMutationRequest_0123',
        {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ username: 'alice' })
        }
    );

    assert.equal(response.status, 503);
    const failure = await response.json();
    assert.equal(failure.code, 'app-inbox-unavailable');
    assert.equal(failure.type, 'api-mutation-failure');
    assert.equal(failure.version, 'canonical.v2');
    assert.equal(failure.retry.kind, 'unavailable');
    assert.equal(directMutationFallbacks, 0);
    const [key] = await queue.getAllKeys();
    if (key === undefined) {
        throw new Error('Expected durable timeout AppInbox key');
    }
    const row = await queue.getItem(key);
    assert.equal(row?.status, EntityStatus.NEW);
    assert.equal(row?.dequeueAudit.attempts, 0);
});

class DurableTimeoutQueue extends InMemoryQueueBox implements AppInboxEntryRepository {
    async readStatusAndAttempts(key: Key): Promise<ResourceInboxStatusAndAttempts | undefined> {
        const entry = await this.getItem(key);
        return entry === undefined ? undefined : { status: entry.status, attempts: entry.dequeueAudit.attempts };
    }

    async writeMaterializedIfAbsentOrReplaceExpired(
        placeholder: ResourceEntry,
        materialize: () => Promise<ResourceEntry>
    ): Promise<ResourceEntry> {
        const existing = await this.getItem(placeholder.key);
        if (existing !== undefined && !isExpiredResourceEntry(existing)) {
            return existing;
        }
        const materialized = await materialize();
        return await this.enqueueIfAbsent({ ...placeholder, resource: materialized.resource });
    }
}
