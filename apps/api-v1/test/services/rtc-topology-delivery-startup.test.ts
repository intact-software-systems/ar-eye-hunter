import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type {
    RtcTopologyDeliveryStreamMaintenancePort,
    RtcTopologyDeliveryStreamScheduler
} from '@shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-stream-service.ts';
import { RtcTopologyDeliveryLeaseLostError } from '@shared-server/rallar-system/topology/replay/delivery/rtc-topology-delivery-stream-service.ts';
import { API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT } from '../../src/composition/create-api-v1-ws-connection-holder-leases.ts';
import {
    computeDatabaseUnreachableLimitMs,
    startApiRtcTopologyDelivery
} from '../../src/runtime/rtc-topology/rtc-topology-delivery-startup.ts';

const STREAM_ID = '00000000-0000-4000-8000-000000000001';

test('API topology delivery startup rejects stream identity collision before readiness', async () => {
    const scheduled: number[] = [];
    const lifecycle = startApiRtcTopologyDelivery({
        isDatabaseReachable: undefined,
        streamId: STREAM_ID,
        repository: repository({ register: 'conflict' }),
        configuration: DELIVERY_CONFIGURATION,
        streamRetirement: API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT,
        scheduler: scheduler(scheduled)
    });

    await assert.rejects(lifecycle.readiness, RtcTopologyDeliveryLeaseLostError);
    assert.deepEqual(scheduled, []);
    lifecycle.stop();
});

test('API topology delivery startup exposes typed post-readiness lease loss', async () => {
    const tasks = new Map<number, () => Promise<void>>();
    const lifecycle = startApiRtcTopologyDelivery({
        isDatabaseReachable: undefined,
        streamId: STREAM_ID,
        repository: repository({ renewal: 'lease-lost' }),
        configuration: DELIVERY_CONFIGURATION,
        streamRetirement: API_V1_RTC_TOPOLOGY_STREAM_RETIREMENT,
        scheduler: {
            repeat: (task, intervalMs) => {
                tasks.set(intervalMs, task);
                return () => {
                    tasks.delete(intervalMs);
                };
            }
        }
    });
    assert.equal(lifecycle.hasValidLease(), false);
    await lifecycle.readiness;
    assert.equal(lifecycle.hasValidLease(), true);

    await tasks.get(DELIVERY_CONFIGURATION.heartbeatIntervalMs)?.();

    await assert.rejects(lifecycle.healthFailure, RtcTopologyDeliveryLeaseLostError);
    assert.equal(lifecycle.hasValidLease(), false);
    assert.equal(tasks.size, 0);
    lifecycle.stop();
});

test('a server gives up its database 40 to 55 s after its last answer, so an outage of 30 s stops none', () => {
    const { heartbeatIntervalMs } = DELIVERY_CONFIGURATION;

    assert.equal(computeDatabaseUnreachableLimitMs(heartbeatIntervalMs, 0), 40_000);
    assert.equal(computeDatabaseUnreachableLimitMs(heartbeatIntervalMs, 1), 55_000);
});

const DELIVERY_CONFIGURATION = {
    publicationRetentionMs: 86_400_000,
    heartbeatIntervalMs: 10_000,
    leaseDurationMs: 30_000,
    antiEntropyIntervalMs: 1_000,
    pageSize: 100,
    maxPagesPerTurn: 10,
    maxEntriesPerTurn: 1_000,
    compactionIntervalMs: 60_000,
    compactionPageSize: 1_000,
    reconnectBatchWindowMs: 25,
    consumerRetentionMs: 86_400_000
} as const;

function repository(
    options: Readonly<{
        register?: 'registered' | 'conflict';
        renewal?: 'renewed' | 'lease-lost';
    }> = {}
): RtcTopologyDeliveryStreamMaintenancePort {
    return {
        registerStream: () =>
            Promise.resolve(
                options.register === 'conflict' ? { status: 'conflict' } : {
                    status: 'registered',
                    stream: {
                        streamId: STREAM_ID,
                        headSequence: 0,
                        retainedFromSequence: 1,
                        leaseExpiresAtEpochMs: 30_000
                    }
                }
            ),
        renewStreamLease: () =>
            Promise.resolve(
                options.renewal === 'lease-lost' ? { status: 'lease-lost' } : {
                    status: 'renewed',
                    stream: {
                        streamId: STREAM_ID,
                        headSequence: 0,
                        retainedFromSequence: 1,
                        leaseExpiresAtEpochMs: 40_000
                    }
                }
            ),
        compactExpiredEntries: () =>
            Promise.resolve({
                scannedStreamCount: 1,
                deletedEntryCount: 0
            }),
        retireExpiredConsumerCursors: () => Promise.resolve({ deletedCursorCount: 0 }),
        retireEmptyStreams: () => Promise.resolve({ deletedStreamCount: 0 })
    };
}

function scheduler(scheduled: number[]): RtcTopologyDeliveryStreamScheduler {
    return {
        repeat: (_task, intervalMs) => {
            scheduled.push(intervalMs);
            return () => undefined;
        }
    };
}
