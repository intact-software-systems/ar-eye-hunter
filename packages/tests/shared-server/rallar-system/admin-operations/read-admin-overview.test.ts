import { describe, expect, it } from 'vitest';
import { NO_DIRECT_MESSAGE_COUNTS, NO_RTC_SIGNAL_COUNTS } from '../communication/rtc-signaling-fixture.ts';

import { ReadAdminOverview } from '@shared-server/rallar-system/admin-operations/read-admin-overview.ts';
import { createDefaultWsQueueBoxServerCapacityCounts } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';

import { createRtcTopologyAdminMetrics } from './test-support/create-rtc-topology-admin-metrics.ts';

const NOW_EPOCH_MS = 1_700_000_000_000;

describe('ReadAdminOverview', () => {
    it('projects one overview from the named admin read use cases', async () => {
        const topologyMetrics = createRtcTopologyAdminMetrics({ topologyUpdateCount: 2 });
        const readOverview = new ReadAdminOverview({
            nowEpochMs: () => NOW_EPOCH_MS,
            serverId: 'test-server',
            readQueues: () =>
                Promise.resolve({
                    generatedAtEpochMs: NOW_EPOCH_MS,
                    warnings: [],
                    queueRows: { total: 4, expired: 2, byTypeStatus: [], topPressure: [] },
                    resultRows: { total: 3, expired: 1, byTypeStatus: [], topPressure: [] }
                }),
            readState: () =>
                Promise.resolve({
                    generatedAtEpochMs: NOW_EPOCH_MS,
                    warnings: [],
                    clients: { totalPrincipals: 3, onlinePrincipals: 1, activeSessions: 2 },
                    groups: { activeGroups: 1, totalActiveMembers: 4, onlineMembers: 2 },
                    events: { recentClientEvents: 6, recentGroupEvents: 7 }
                }),
            readCrdt: () =>
                Promise.resolve({
                    generatedAtEpochMs: NOW_EPOCH_MS,
                    warnings: [],
                    documents: { total: 5, byLifecycle: [], byScopeType: [] },
                    storage: { updates: 8, snapshots: 2, storedUpdateBytes: 128 }
                }),
            readSystem: () =>
                Promise.resolve({
                    generatedAtEpochMs: NOW_EPOCH_MS,
                    warnings: [],
                    runtimeState: { rows: 9, expiredRows: 2, byNamespace: [] },
                    appData: { rows: 7, expiredRows: 1, byNamespaceStore: [] },
                    stateEvents: { clientEvents: 6, groupEvents: 7 },
                    configuration: {}
                }),
            readRealtime: () =>
                Promise.resolve({
                    generatedAtEpochMs: NOW_EPOCH_MS,
                    warnings: [{
                        code: 'process-local-realtime',
                        message: 'Process-local metrics',
                        source: 'ws'
                    }],
                    websocket: {
                        connectionCount: 2,
                        openConnectionCount: 1,
                        connectionIds: ['closed-1', 'open-1'],
                        openConnectionIds: ['open-1']
                    },
                    rtcTopology: { metrics: topologyMetrics, processLocal: true },
                    groupFormation: { processLocal: true },
                    almReceipts: {
                        diagnostics: { capacity: 256, messages: [] },
                        losses: {
                            droppedCounts: 0,
                            expiredOpenReceipts: 0,
                            unstoredTerminalReceipts: 0,
                            absentEndedHeads: 0,
                            abandonedEndedReceipts: 0,
                            failedEnds: 0,
                            failedOpens: 0,
                            failedCounts: 0
                        },
                        processLocal: true
                    },
                    almCapacity: {
                        counts: createDefaultWsQueueBoxServerCapacityCounts().getCounts(),
                        processLocal: true
                    },
                    almInbound: { losses: { lostParks: 0, droppedIdentityConflictNacks: 0, droppedUnreachableListNacks: 0 }, processLocal: true },
                    caches: { groupAudienceSnapshots: 0, groupAudienceMemberships: 0, processLocal: true },
                    appOutbox: { exhaustedRowsByType: {}, processLocal: true },
                    replicaLinks: {
                        mode: 'disabled',
                        links: [],
                        refusals: {
                            busy: 0,
                            silent: 0,
                            'hello-refused': 0,
                            'unknown-peer': 0,
                            'proof-refused': 0,
                            'verifier-refused': 0,
                            'out-of-turn': 0,
                            'frame-too-large': 0
                        },
                        proofRefusals: {
                            'not-a-certificate': 0,
                            'wrong-authority': 0,
                            'not-yet-valid': 0,
                            expired: 0,
                            'bad-signature': 0
                        },
                        notices: { sent: 0, dropped: { 'link-down': 0, 'link-full': 0 } },
                        processLocal: true
                    },
                    rtcSignals: { counts: NO_RTC_SIGNAL_COUNTS, processLocal: true },
                    fastMessages: { counts: NO_DIRECT_MESSAGE_COUNTS, processLocal: true },
                    alm: { deliveredMarkers: 0, processLocal: false }
                })
        });

        await expect(readOverview.run({
            adminSession: createAdminSession()
        })).resolves.toMatchObject({
            generatedAtEpochMs: NOW_EPOCH_MS,
            serverId: 'test-server',
            health: { status: 'ok' },
            websocket: { connectionCount: 2, openConnectionCount: 1 },
            realtime: { topologyMetrics },
            queues: { queuedRows: 4, resultRows: 3, expiredRows: 3 },
            state: { activeSessions: 2, activeGroups: 1 },
            crdt: { documents: 5, updates: 8, snapshots: 2, storedUpdateBytes: 128 },
            system: { runtimeStateRows: 9, appDataRows: 7 }
        });
    });
});

function createAdminSession() {
    return {
        clientId: 'platform-admin',
        username: 'admin',
        accessToken: 'access-token',
        sessionId: 'admin-session',
        expiresAtEpochMs: NOW_EPOCH_MS + 60_000
    };
}
