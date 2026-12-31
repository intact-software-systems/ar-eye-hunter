import { describe, expect, it } from 'vitest';

import { ReadAdminRealtime } from '@shared-server/rallar-system/admin-operations/read-admin-realtime.ts';
import { emptyGroupFormationMetrics } from '@shared-server/rallar-system/observability/formation-metrics.ts';
import { ALInboundParkLosses } from '@shared/alm/inbound/lane/al-inbound-park-losses.ts';
import { createDefaultWsQueueBoxServerCapacityCounts } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import { WsQueueBoxServerReceiptLosses } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts';

import { NO_DIRECT_MESSAGE_COUNTS, NO_RTC_SIGNAL_COUNTS } from '../communication/rtc-signaling-fixture.ts';
import { createRtcTopologyAdminMetrics } from './test-support/create-rtc-topology-admin-metrics.ts';

const NOW_EPOCH_MS = 1_700_000_000_000;
const REPLICA_LINKS = {
    mode: 'mutual-tls',
    links: [
        { peerStreamId: 'b', status: 'up', forMs: 1_200, roundTripMs: 0.4 },
        { peerStreamId: 'c', status: 'down', forMs: 300, reason: 'connect-failed' }
    ],
    refusals: {
        busy: 0,
        silent: 1,
        'hello-refused': 0,
        'unknown-peer': 2,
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
} as const;

describe('ReadAdminRealtime', () => {
    it('reads the current websocket and process-local metric owners', async () => {
        const formationMetrics = {
            ...emptyGroupFormationMetrics(),
            presenceSummaryExpansionCount: 4
        };
        const topologyMetrics = createRtcTopologyAdminMetrics({ topologyUpdateCount: 2 });
        const receiptLosses = new WsQueueBoxServerReceiptLosses();
        receiptLosses.recordDroppedCount();
        receiptLosses.recordDroppedCount();
        receiptLosses.recordExpiredOpenReceipt();
        receiptLosses.recordUnstoredTerminalReceipt();
        receiptLosses.recordAbsentEndedHead();
        receiptLosses.recordAbsentEndedHead();
        receiptLosses.recordAbandonedEndedReceipt();
        receiptLosses.recordAbandonedEndedReceipt();
        receiptLosses.recordAbandonedEndedReceipt();
        for (let failedEnd = 0; failedEnd < 4; failedEnd += 1) {
            receiptLosses.recordFailedEnd();
        }
        for (let index = 0; index < 5; index += 1) {
            receiptLosses.recordFailedOpen();
        }
        for (let index = 0; index < 6; index += 1) {
            receiptLosses.recordFailedCount();
        }
        const capacityCounts = createDefaultWsQueueBoxServerCapacityCounts();
        capacityCounts.recordRefusal({ code: 'capacity', limit: 'send-rate', message: 'send-rate' });
        const parkLosses = new ALInboundParkLosses();
        parkLosses.recordLostPark();
        parkLosses.recordLostPark();
        parkLosses.recordDroppedIdentityConflictNack();
        for (let index = 0; index < 3; index += 1) {
            parkLosses.recordDroppedUnreachableListNack();
        }
        const readRealtime = new ReadAdminRealtime({
            nowEpochMs: () => NOW_EPOCH_MS,
            serverId: 'test-server',
            readWebSocketStatus: () => ({
                transport: 'ws-server',
                connectionCount: 2,
                openConnectionCount: 1,
                connectionIds: ['closed-1', 'open-1'],
                openConnectionIds: ['open-1'],
                connections: [
                    { connectionId: 'closed-1', isOpen: false },
                    { connectionId: 'open-1', isOpen: true }
                ]
            }),
            readRtcTopologyMetrics: () => topologyMetrics,
            readGroupFormationMetrics: () => formationMetrics,
            readAlmReceipts: () => ({ capacity: 256, messages: [] }),
            readAlmReceiptLosses: () => receiptLosses.getCounts(),
            readAlmCapacity: () => capacityCounts.getCounts(),
            readAlmInboundLosses: () => ({
                lostParks: parkLosses.getLostParks(),
                droppedIdentityConflictNacks: parkLosses.getDroppedIdentityConflictNacks(),
                droppedUnreachableListNacks: parkLosses.getDroppedUnreachableListNacks()
            }),
            readCacheSizes: () => ({ groupAudienceSnapshots: 7, groupAudienceMemberships: 9 }),
            readAppOutboxExhaustedRows: () => ({ GROUP_PRESENCE_SUMMARY: 2 }),
            readReplicaLinks: () => REPLICA_LINKS,
            readRtcSignalCounts: () => ({ ...NO_RTC_SIGNAL_COUNTS, accepted: 3, written: 2, forwarded: 1 }),
            readFastMessageCounts: () => ({ ...NO_DIRECT_MESSAGE_COUNTS, accepted: 5, written: 145 }),
            readAlmDeliveredMarkers: () => Promise.resolve(259)
        });

        const realtime = await readRealtime.run({ adminSession: createAdminSession() });

        expect(realtime.caches).toEqual({ groupAudienceSnapshots: 7, groupAudienceMemberships: 9, processLocal: true });
        expect(realtime.almReceipts).toEqual({
            diagnostics: { capacity: 256, messages: [] },
            losses: {
                droppedCounts: 2,
                expiredOpenReceipts: 1,
                unstoredTerminalReceipts: 1,
                absentEndedHeads: 2,
                abandonedEndedReceipts: 3,
                failedEnds: 4,
                failedOpens: 5,
                failedCounts: 6
            },
            processLocal: true
        });
        expect(realtime.almCapacity).toEqual({ counts: capacityCounts.getCounts(), processLocal: true });
        expect(realtime.almCapacity.counts).toMatchObject({ refused: { sendRate: 1 } });
        expect(realtime.almCapacity.counts).not.toHaveProperty('enforced');
        expect(realtime.almInbound).toEqual({
            losses: { lostParks: 2, droppedIdentityConflictNacks: 1, droppedUnreachableListNacks: 3 },
            processLocal: true
        });
        expect(realtime.appOutbox).toEqual({ exhaustedRowsByType: { GROUP_PRESENCE_SUMMARY: 2 }, processLocal: true });
        expect(realtime.replicaLinks).toEqual(REPLICA_LINKS);
        expect(realtime.rtcSignals).toEqual({
            counts: { ...NO_RTC_SIGNAL_COUNTS, accepted: 3, written: 2, forwarded: 1 },
            processLocal: true
        });
        expect(realtime.fastMessages).toEqual({
            counts: { ...NO_DIRECT_MESSAGE_COUNTS, accepted: 5, written: 145 },
            processLocal: true
        });
        expect(realtime).toMatchObject({
            generatedAtEpochMs: NOW_EPOCH_MS,
            serverId: 'test-server',
            websocket: {
                connectionCount: 2,
                openConnectionCount: 1,
                connectionIds: ['closed-1', 'open-1'],
                openConnectionIds: ['open-1']
            },
            rtcTopology: {
                metrics: topologyMetrics,
                processLocal: true
            },
            groupFormation: {
                metrics: formationMetrics,
                processLocal: true
            },
            alm: { deliveredMarkers: 259, processLocal: false }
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
