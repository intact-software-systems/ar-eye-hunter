import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';
import assert from 'node:assert/strict';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../../../packages/tests/shared-server/rallar-system/app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { TEST_DISCONNECTED_SESSION_RETENTION_MS } from '../../../../packages/tests/shared-server/rallar-system/client-state/test-disconnected-session-retention.ts';
import { TEST_STATE_EVENT_RETENTION_LIMITS } from '../../../../packages/tests/shared-server/rallar-system/state-events/retention/test-state-event-retention-limits.ts';
import type { CreateApiV1RuntimeInput } from '../../src/composition/create-api-v1-runtime.ts';
import type { ApiV1DatabaseNotificationPort } from '../../src/db/api-v1-database-lifecycle.ts';
import { readDatedWith } from '../../src/db/dated-database-read.ts';
import { createLocalQueuePubSubBus } from '../../src/db/local-queue-pubsub-bridge.ts';
import { createApiV1TestQueueResilience } from '../api-v1-test-queue-resilience.ts';

export namespace TestNotificationPort {
    export interface Listener {
        readonly onMessage: (payload: string) => void | Promise<void>;
        readonly onSubscribed: (() => void) | undefined;
    }
}

/** Exercises production transport callbacks without substituting runtime construction. */
export class TestNotificationPort implements ApiV1DatabaseNotificationPort {
    private readonly listeners = new Map<string, TestNotificationPort.Listener[]>();
    async notify(channel: string, message: object): Promise<void> {
        for (const listener of this.listeners.get(channel) ?? []) {
            await listener.onMessage(JSON.stringify(message));
        }
    }
    async listen(
        channel: string,
        onMessage: (payload: string) => void | Promise<void>,
        onSubscribed?: () => void
    ): Promise<void> {
        const listeners = this.listeners.get(channel) ?? [];
        listeners.push({ onMessage, onSubscribed });
        this.listeners.set(channel, listeners);
        onSubscribed?.();
    }
    resubscribe(channel: string): void {
        const listeners = this.listeners.get(channel);
        assert.ok(listeners);
        assert.ok(
            listeners.some((listener) => listener.onSubscribed !== undefined),
            `Missing subscription readiness for ${channel}`
        );
        listeners.forEach((listener) => listener.onSubscribed?.());
    }
}

/** What `createApiV1Runtime` takes, with a stream id and names of its own, so several runtimes can share one database. */
export function createApiV1RuntimeTestInput(
    database: PSqlSql,
    backgroundTasks: CreateApiV1RuntimeInput['backgroundTasks'],
    notification: ApiV1DatabaseNotificationPort
): CreateApiV1RuntimeInput {
    const identity = crypto.randomUUID();
    return {
        database,
        readDated: (read) => readDatedWith(database, read),
        isDatabaseReachable: undefined,
        backgroundTasks,
        serviceId: `api-${identity}`,
        publisherStreamId: crypto.randomUUID(),
        queuePubSubPublisherId: `publisher-${identity}`,
        queuePubSubChannel: 'runtime-test-ws',
        queuePubSubLocalBus: createLocalQueuePubSubBus(),
        wsRuntimeName: `ws-${identity}`,
        authCredentialSecret: 'a'.repeat(32),
        maxConcurrentPasswordDerivations: 1,
        nowEpochMs: Date.now,
        timing: () => {},
        appInboxOptions: { nowEpochMs: Date.now },
        appInboxNewLaneConcurrency: 1,
        appInboxNewLaneHeldRows: 4,
        appInboxFinishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        disconnectedSessionRetentionMs: TEST_DISCONNECTED_SESSION_RETENTION_MS,
        stateEventRetention: TEST_STATE_EVENT_RETENTION_LIMITS,
        roomOwnedAppDataBindings: [],
        groupCapacity: { defaultMaxMembers: 10 },
        groupCurrentSnapshotCacheMaxEntries: 512,
        groupFormationRecomputeDebounceMs: 250,
        groupFormationRecomputeMaxWaitMs: 1000,
        databasePubSubMode: 'postgres',
        databaseConnections: 5,
        databaseNotification: notification,
        topologyReplay: { mode: 'disabled', queueWorkers: 'disabled' },
        topologyDelivery: TEST_TOPOLOGY_DELIVERY,
        adminClientIds: ['admin'],
        refusedClientIds: [],
        rtcTopologyOptions: { rttReplanMinimumLayoutAgeMs: 15000 },
        rttRefinementGateConfig: { minIntervalMs: 0, vivaldiDeltaThresholdMs: 0 },
        crdtPolicies: [{ documentType: '*', rollout: 'disabled' }],
        grantedTopics: new WsGrantedTopicSet(),
        wsCapacityLimits: WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
        resilience: {
            inbox: createApiV1TestQueueResilience(),
            outbox: createApiV1TestQueueResilience(),
            appOutbox: createApiV1TestQueueResilience()
        }
    };
}
export const TEST_TOPOLOGY_DELIVERY: CreateApiV1RuntimeInput['topologyDelivery'] = {
    publicationRetentionMs: 86_400_000,
    heartbeatIntervalMs: 10_000,
    leaseDurationMs: 120_000,
    antiEntropyIntervalMs: 1_000,
    pageSize: 100,
    maxPagesPerTurn: 10,
    maxEntriesPerTurn: 1_000,
    compactionIntervalMs: 60_000,
    compactionPageSize: 1_000,
    reconnectBatchWindowMs: 25,
    consumerRetentionMs: 86_400_000
};
