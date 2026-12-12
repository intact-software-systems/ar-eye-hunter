import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { DeferredOverlayTopologies } from '@shared-web/browser/state-cache/deferred-overlay-topologies.ts';
import { adoptOverlayTopology } from '@shared-web/browser/state-cache/overlay-topology-message-dispatch.ts';
import { newALMulticastMessage } from '@shared/al-contracts/al-contract.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { validateAuthoritativeGroupSnapshot, validateAuthoritativeOverlayTopologySnapshot } from '@shared/api/authoritative-state-validation.ts';
import { toGroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupSnapshot, GroupStateCausalRevision } from '@shared/api/group-types.ts';
import { toOverlayInfoForSession, type RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import { computeRtcOutboundCarrierAvailability } from '@shared/multicast/compute-rtc-outbound-carrier-availability.ts';
import { findGroupStateSnapshotByRef, setGroupStateSnapshot } from '@shared/repository/group-state-snapshots-repository.ts';
import { findAcceptedOverlayById } from '@shared/repository/overlays-repository.ts';
import {
    acceptGroupSnapshotUpdate,
    reconcileGroupSnapshotAcceptedLayout,
    type GroupSnapshotRtcSyncPort
} from '@shared/services/group-snapshot-rtc-sync.ts';

import { configureTestCacheRepositories } from '../../configure-test-cache-repositories.ts';
import { toDrainingGroupSnapshot } from '../../shared-server/rallar-system/topology/rtc-topology-test-fixtures.ts';
import { writeAcceptedServerOverlay } from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { createGroupSnapshotFixture } from '../authoritative-group-fixtures.ts';

const roomRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const overlayId = toScopedOverlayId(roomRef);
const sessionIds = ['receiver', 'sender'];

/** The native connection effect is outside this cache/authority test; all cache adoption and send policy are real. */
const rtc: GroupSnapshotRtcSyncPort = {
    acceptGroupUpdate: async () => undefined,
    delete: async () => true,
    has: () => true,
    ensureAllGroupsConnected: async () => undefined
};

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    onTestFinished(() => {
        vi.useRealTimers();
    });
    configureTestCacheRepositories();
});

describe('RTC authority advancing past the layout received before reconnect', () => {
    it.each(['group-first', 'layout-first'] as const)('recovers through %s delivery while refusing the superseded layout', async (order) => {
        const deferredTopologies = new DeferredOverlayTopologies();
        const old = topology({ groupRevision: 35, presenceRevision: 25 }, 7);
        await acceptSnapshot(snapshot({ groupRevision: 36, presenceRevision: 25 }, old));
        await publish(old, deferredTopologies);
        expect(availability().kind).toBe('available');

        // The plan made during the sender's disconnect was delivered only to the receiver.
        // Its subsequent acceptance reaches both now-present sessions, as in #754.
        const whileAway = topology({ groupRevision: 36, presenceRevision: 25 }, 8, ['receiver']);
        await acceptSnapshot(snapshot({ groupRevision: 37, presenceRevision: 26 }, whileAway));
        expect(findAcceptedOverlayById(overlayId)).toBeUndefined();
        expect(availability()).toMatchObject({ kind: 'unavailable', reason: 'RTC room has no cached overlay that is its exact accepted layout' });
        expect(await publish(old, deferredTopologies)).toMatchObject({ role: 'superseded', changed: false });

        const current = topology({ groupRevision: 37, presenceRevision: 26 }, 9);
        const authority = snapshot({ groupRevision: 38, presenceRevision: 26 }, current);
        if (order === 'group-first') {
            await acceptSnapshot(authority);
            expect(availability().kind).toBe('unavailable');
            await publish(current, deferredTopologies);
        }
        else {
            await publish(current, deferredTopologies);
            expect(availability().kind).toBe('unavailable');
            await acceptSnapshot(authority);
        }

        expect(availability().kind).toBe('available');
        expect(findAcceptedOverlayById(overlayId)?.overlayVersion).toBe(9);
        expect(await publish(whileAway, deferredTopologies)).toMatchObject({ role: 'superseded', changed: false });
        expect(availability().kind).toBe('available');
    });
});

describe('a draining session whose room moves past the layout it holds', () => {
    // The layout planned without the draining session reaches only the sessions it names, so the session sees it only as
    // its room's accepted identity; it keeps relaying over the layout it holds until it leaves.
    it('keeps the layout it holds and stays available over it', async () => {
        const deferredTopologies = new DeferredOverlayTopologies();
        const held = topology({ groupRevision: 35, presenceRevision: 25 }, 7);
        await acceptSnapshot(snapshot({ groupRevision: 36, presenceRevision: 25 }, held));
        await publish(held, deferredTopologies);

        const withoutSender = topology({ groupRevision: 36, presenceRevision: 26 }, 8, ['receiver']);
        await acceptSnapshot(toDrainingGroupSnapshot(snapshot({ groupRevision: 36, presenceRevision: 26 }, withoutSender), 'sender', 1_000));

        expect(findAcceptedOverlayById(overlayId)?.overlayVersion).toBe(7);
        expect(availability().kind).toBe('available');
    });

    // A re-plan that still names the session, published before its drain was planned, is promoted as for any session.
    it('still promotes a layout it holds planned that the room names accepted', async () => {
        const deferredTopologies = new DeferredOverlayTopologies();
        const held = topology({ groupRevision: 35, presenceRevision: 25 }, 7);
        await acceptSnapshot(snapshot({ groupRevision: 36, presenceRevision: 25 }, held));
        await publish(held, deferredTopologies);
        const stillNamingSender = topology({ groupRevision: 36, presenceRevision: 25 }, 8);
        await publish(stillNamingSender, deferredTopologies);

        await acceptSnapshot(toDrainingGroupSnapshot(snapshot({ groupRevision: 36, presenceRevision: 26 }, stillNamingSender), 'sender', 1_000));

        expect(findAcceptedOverlayById(overlayId)?.overlayVersion).toBe(8);
        expect(availability().kind).toBe('available');
    });
});

// Each simulated session of the relay mesh fixture holds its own repositories, so the reconcile takes them as an input.
describe('a session reconciling the layout held in its own repositories', () => {
    it.each(
        [
            ['keeps the layout it holds while it drains', true, 7],
            ['drops the layout it holds when it does not drain', false, undefined]
        ] as const
    )('%s', (name, draining, heldVersion) => {
        const repositories = new RepositoryManager();
        configureTestCacheRepositories(repositories, () => Date.now());
        const held = topology({ groupRevision: 35, presenceRevision: 25 }, 7);
        writeAcceptedServerOverlay(overlayId, toOverlayInfoForSession(held, 'sender'), repositories);
        const moved = snapshot({ groupRevision: 36, presenceRevision: 26 }, topology({ groupRevision: 36, presenceRevision: 26 }, 8, ['receiver']));

        reconcileGroupSnapshotAcceptedLayout({
            snapshot: draining ? toDrainingGroupSnapshot(moved, 'sender', 1_000) : moved,
            localSessionId: 'sender',
            overlayId,
            repositories
        });

        expect(findAcceptedOverlayById(overlayId, repositories)?.overlayVersion, name).toBe(heldVersion);
        expect(findAcceptedOverlayById(overlayId)).toBeUndefined();
    });
});

async function acceptSnapshot(value: GroupSnapshot): Promise<void> {
    validateAuthoritativeGroupSnapshot(value, roomRef);
    setGroupStateSnapshot(value);
    await acceptGroupSnapshotUpdate(value, rtc, { localSessionId: 'sender', bootstrapDegree: 5 });
}

function publish(value: RallarOverlayTopologySnapshot, deferredTopologies: DeferredOverlayTopologies) {
    validateAuthoritativeOverlayTopologySnapshot(value, roomRef);
    return adoptOverlayTopology({
        topology: value,
        sessionId: 'sender',
        adoption: 'publication',
        deferredTopologies,
        webRtcGroupManager: { notifyOverlayTopologyChanged: async () => undefined }
    });
}

function availability() {
    return computeRtcOutboundCarrierAvailability({
        message: newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'room.test', resourceId: 'message', contextId: 'room-test' },
            groupRef: roomRef,
            typeId: 'test',
            resource: {},
            options: {
                reliability: 'best-effort',
                ack: 'none'
            }
        }),
        selfPeerId: 'sender',
        selfPrincipalId: 'sender',
        observation: {
            overlayId,
            room: findGroupStateSnapshotByRef(roomRef),
            overlay: findAcceptedOverlayById(overlayId),
            layoutChanges: { transitions: [], replacedLayoutOverlapMs: 15_000, planned: null },
            connectedPeerIds: ['receiver'],
            nowMs: Date.now()
        }
    });
}

function snapshot(causalRevision: GroupStateCausalRevision, accepted: RallarOverlayTopologySnapshot): GroupSnapshot {
    const base = createGroupSnapshotFixture({ ...roomRef, sessionIds });
    return {
        ...base,
        causalRevision,
        group: {
            ...base.group,
            snapshotVersion: causalRevision.groupRevision,
            presenceVersion: causalRevision.presenceRevision,
            acceptedLayoutIdentity: toGroupLayoutIdentity(accepted)
        }
    };
}

function topology(
    sourceGroupStateCausalRevision: GroupStateCausalRevision,
    version: number,
    activeSessionIds: string[] = sessionIds
): RallarOverlayTopologySnapshot {
    return {
        groupRef: roomRef,
        overlayId,
        sourceGroupStateCausalRevision,
        version,
        state: 'active',
        name: 'room',
        topology: 'star',
        activeSessionIds,
        nextHopsBySessionId: Object.fromEntries(activeSessionIds.map((sessionId) => [
            sessionId,
            activeSessionIds.filter((peerId) => peerId !== sessionId)
        ])),
        degreeLimit: 5,
        createdByClientId: 'server',
        createdAtEpochMs: 1,
        updatedAtEpochMs: version
    };
}
