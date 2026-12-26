import { describe, expect, it } from 'vitest';

import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';
import { createTestGroup } from '../create-test-group.ts';
import { createSimulatedRtcConnections } from './simulated-rtc-connection-service.ts';
import { createTestGroupPeerLedger } from './web-rtc-group-manager-test-fixture.ts';

describe('WebRtcGroupManager overlay roles', () => {
    it('uses planned topology for RTT evidence and dials both layouts while active', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const plannedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const rtc = createSimulatedRtcConnections('local').service;
        const group = createGroupSnapshot();
        const overlayId = toScopedOverlayId(group.group);
        const manager = new WebRtcGroupManager(
            rtc,
            createTestGroupPeerLedger(rtc.input.sessionId, {
                groupCache,
                plannedOverlayCache,
                acceptedOverlayCache
            }, { maxPeerConnections: 10, overlayTransitionGraceMs: 0 }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );
        plannedOverlayCache.set(
            overlayId,
            createOverlayInfo(group, ['peer-planned'], 2)
        );
        acceptedOverlayCache.set(
            overlayId,
            createOverlayInfo(group, ['peer-accepted'], 1)
        );

        await manager.acceptGroupUpdate(group);

        expect(manager.rttReportingPeerIds({ degreeLimit: 1 })).toEqual(['peer-planned']);
        expect(manager.state().desiredPeerIds).toEqual(['peer-accepted', 'peer-planned']);
        expect(rtc.inFlightPeerIds().slice().sort()).toEqual(['peer-accepted', 'peer-planned']);
        expect(manager.readDiagnostics()).toMatchObject({ connectAttemptCount: 2, connectFailureCount: 0 });
    });

    it('goes on measuring its layout links once the planned layout became the accepted one', async () => {
        const plannedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const rtc = createSimulatedRtcConnections('local').service;
        const otherPeerIds = Array.from({ length: 29 }, (_, index) => `peer-${String(index).padStart(2, '0')}`);
        const group = createGroupSnapshot(otherPeerIds);
        const overlayId = toScopedOverlayId(group.group);
        const manager = new WebRtcGroupManager(
            rtc,
            createTestGroupPeerLedger(rtc.input.sessionId, {
                groupCache: new LatestRepository<string, GroupSnapshot>(),
                plannedOverlayCache,
                acceptedOverlayCache
            }, { maxPeerConnections: 10, overlayTransitionGraceMs: 0 }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );
        const layout = createOverlayInfo(group, ['peer-03', 'peer-11', 'peer-27'], 1, 3);

        plannedOverlayCache.set(overlayId, layout);
        await manager.acceptGroupUpdate(group);
        expect(manager.rttReportingPeerIds()).toEqual(layout.nextHopSessionIds);

        acceptedOverlayCache.set(overlayId, layout);
        plannedOverlayCache.delete(overlayId);
        expect(manager.rttReportingPeerIds()).toEqual(layout.nextHopSessionIds);
    });
});

function createGroupSnapshot(
    otherPeerIds: readonly string[] = ['peer-accepted', 'peer-planned']
): GroupSnapshot {
    const group = createTestGroup({
        groupId: 'group-1',
        snapshotVersion: 1,
        rosterVersion: 1,
        presenceVersion: 1
    });
    return {
        causalRevision: { groupRevision: 1, presenceRevision: 1 },
        group,
        members: [],
        activeSessions: [
            createActiveSession('local'),
            ...otherPeerIds.map(createActiveSession)
        ],
        memberCount: otherPeerIds.length + 1,
        onlineMemberCount: otherPeerIds.length + 1,
        publicationGrants: []
    };
}

function createActiveSession(sessionId: string): GroupSnapshot['activeSessions'][number] {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId: 'group-1',
        principalId: sessionId,
        sessionId,
        generationId: 'generation-1',
        connectionGenerationId: 'ws-generation-1',
        publicationKey: null,
        drainingAtEpochMs: null,
        generationVersion: 1,
        status: 'active',
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: 1,
        expiresAtEpochMs: 60_000,
        disconnectedAtEpochMs: null,
        disconnectReason: null
    };
}

function createOverlayInfo(
    group: GroupSnapshot,
    nextHopSessionIds: readonly string[],
    overlayVersion: number,
    degreeLimit = 1
): OverlayInfo {
    return {
        sourceGroupStateCausalRevision: {
            groupRevision: overlayVersion,
            presenceRevision: overlayVersion
        },
        provenance: 'server',
        state: 'active',
        overlayId: toScopedOverlayId(group.group),
        groupRef: group.group,
        topology: 'tree',
        name: group.group.displayName,
        createdByClientId: 'server',
        createdAtEpochMs: 1,
        nextHopSessionIds: [...nextHopSessionIds],
        nextHopsBySessionId: undefined,
        degreeLimit,
        overlayVersion,
        updatedAtEpochMs: overlayVersion
    };
}
