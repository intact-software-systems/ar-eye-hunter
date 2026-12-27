// dprint-ignore
import {
    describe,
    expect,
    it
} from 'vitest';

import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import type { WebRtcGroupPeerLedger } from '@shared/services/group-dial/web-rtc-group-peer-ledger.ts';
import { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';
import type { WebRtcGroupPeerSelection } from '@shared/services/webrtc-group-manager-contracts.ts';
import { createSimulatedRtcConnections } from './simulated-rtc-connection-service.ts';
import { UNGATED_TEST_PEER_ADMISSION } from './ungated-test-peer-admission.ts';
import {
    acceptActiveLayoutGroup,
    createGroupSnapshot,
    createOverlayInfo,
    createRtcConnectionHarness,
    createTestGroupPeerLedger,
    type RtcConnectionHarness
} from './web-rtc-group-manager-test-fixture.ts';

describe('WebRtcGroupManager', () => {
    it('notifies with final desired and canonical degree-limited RTT peers after dial reconciliation', async () => {
        const rtcQBox = createRtcConnectionHarness('session-b');
        const notifications: ReconciledPeerSelectionObservation[] = [];
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, {
                groupCache: new LatestRepository<string, GroupSnapshot>(),
                acceptedOverlayCache
            }),
            {
                rttReportingDegreeLimit: 1,
                onDesiredPeerIdsChanged: (selection) =>
                    notifications.push({
                        ...selection,
                        knownPeerIds: rtcQBox.knownPeerIds()
                    }),
                onOverlayAdopted: async () => {},
                onReconcilePassEnded: () => {},
                timers: createDefaultTimers()
            }
        );
        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({
                groupId: 'room',
                membershipVersion: 1,
                memberSessionIds: ['session-a', 'session-b', 'session-c', 'session-d']
            })
        );
        expect(notifications).toEqual([{
            desiredPeerIds: ['session-a', 'session-c', 'session-d'],
            rttReportingPeerIds: ['session-d'],
            knownPeerIds: ['session-a', 'session-c', 'session-d']
        }]);
    });

    it('runs the adoption hook on each overlay adoption and on no other change', async () => {
        const rtcQBox = createRtcConnectionHarness('session-b');
        let adoptions = 0;
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, {
                groupCache: new LatestRepository<string, GroupSnapshot>()
            }),
            {
                onOverlayAdopted: async () => {
                    adoptions += 1;
                },
                onReconcilePassEnded: () => {},
                timers: createDefaultTimers()
            }
        );

        await manager.ensureAllGroupsConnected();
        await manager.ensureAllGroupsConnected();
        await manager.notifyOverlayTopologyChanged();

        expect(adoptions).toBe(1);
    });

    it('dials group-present peers before the global client cache converges', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('local');
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, { overlayTransitionGraceMs: 0 }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );

        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: ['local', 'peer-a'] })
        );

        expect(rtcQBox.knownPeerIds()).toEqual(['peer-a']);
        expect(manager.rttReportingPeerIds({ degreeLimit: 1 })).toEqual(['peer-a']);
        expect(manager.state()).toMatchObject({ connectablePeerIds: ['peer-a'] });
    });

    it('reports its peers from group presence and its own lanes, never from cached client snapshots', async () => {
        const rtcQBox = createRtcConnectionHarness('local');
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, {
                groupCache: new LatestRepository<string, GroupSnapshot>(),
                acceptedOverlayCache
            }, { overlayTransitionGraceMs: 0 }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );

        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: ['local', 'peer-a'] })
        );

        expect(Object.keys(manager.state()).toSorted()).toEqual([
            'connectablePeerIds',
            'desiredPeerIds',
            'groupIds',
            'peerIdsWithNoReconnectableLanes',
            'peerOwners'
        ]);
    });

    it('does not dial a stale accepted peer absent from current group presence', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const rtcQBox = createRtcConnectionHarness('self');
        const groupPeerLedger = createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, {
            overlayTransitionGraceMs: 0
        });
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            groupPeerLedger,
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );
        const group = createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: ['self'] });
        const otherGroup = createGroupSnapshot({ groupId: 'group-2', membershipVersion: 1, memberSessionIds: ['self', 'peer-stale'] });
        acceptedOverlayCache.set(
            toScopedOverlayId(group.group),
            createOverlayInfo(group, ['peer-stale'])
        );
        acceptedOverlayCache.set(
            toScopedOverlayId(otherGroup.group),
            createOverlayInfo(otherGroup, [])
        );

        await manager.acceptGroupUpdate(group);
        await manager.acceptGroupUpdate(otherGroup);

        expect(manager.state()).toMatchObject({
            desiredPeerIds: ['peer-stale'],
            connectablePeerIds: []
        });
        expect(rtcQBox.knownPeerIds()).toEqual([]);
        expect(groupPeerLedger.isPeerDialAllowedByAnyGroup('peer-stale')).toBe(false);
    });

    it('invalidates dial permission and keeps the established edge when presence leaves an unchanged accepted layout', async () => {
        const { connection, manager, groupPeerLedger, group } = await createAcceptedPresenceScenario('self', ['peer-a']);
        connection.nativePeer('peer-a').setConnected();
        expect(groupPeerLedger.isPeerDialAllowedByAnyGroup('peer-a')).toBe(true);

        await manager.acceptGroupUpdate(toPresenceUpdate(group, 2, ['self']));

        expect(groupPeerLedger.ownerGroupsOfPeer('peer-a')).toEqual(['room']);
        expect(groupPeerLedger.isPeerDialAllowedByAnyGroup('peer-a')).toBe(false);
        // A signal names a room that allows dialing its peer: with none, it has no room to name.
        expect(groupPeerLedger.resolveSignalRoomOfPeer('peer-a')).toBeUndefined();
        expect(connection.service.activePeerIds()).toEqual(['peer-a']);
    });

    it('drops the offering side dial to a peer that leaves presence and dials afresh when presence returns', async () => {
        const { connection, manager, group } = await createAcceptedPresenceScenario('self', ['peer-a', 'peer-b']);
        const strandedDial = connection.nativePeer('peer-a');
        const presentPeerDial = connection.nativePeer('peer-b');

        await manager.acceptGroupUpdate(toPresenceUpdate(group, 2, ['self', 'peer-b']));
        // Signaling is live-only, so an offer to a session that left presence is never answered.
        expect(strandedDial.connectionState).toBe('closed');
        expect(connection.service.inFlightPeerIds()).toEqual(['peer-b']);
        expect(connection.nativePeer('peer-b')).toBe(presentPeerDial);

        await manager.acceptGroupUpdate(toPresenceUpdate(group, 3, ['self', 'peer-a', 'peer-b']));

        expect(connection.service.inFlightPeerIds()).toEqual(['peer-b', 'peer-a']);
        expect(connection.nativePeer('peer-a')).not.toBe(strandedDial);
    });

    it('keeps the answering side setup when the offering peer leaves presence', async () => {
        const { connection, manager, group } = await createAcceptedPresenceScenario('a-self', ['z-peer']);
        const answeringSetup = connection.nativePeer('z-peer');

        await manager.acceptGroupUpdate(toPresenceUpdate(group, 2, ['a-self']));

        expect(connection.service.inFlightPeerIds()).toEqual(['z-peer']);
        expect(connection.nativePeer('z-peer')).toBe(answeringSetup);
    });

    it('names the next room that allows dialing a peer once the first one no longer does', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('self');
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const groupPeerLedger = createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, {
            overlayTransitionGraceMs: 0
        });
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            groupPeerLedger,
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );
        const first = createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: ['self', 'peer-a'] });
        await acceptActiveLayoutGroup(manager, acceptedOverlayCache, first);
        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-2', membershipVersion: 1, memberSessionIds: ['self', 'peer-a'] })
        );
        expect(groupPeerLedger.resolveSignalRoomOfPeer('peer-a')).toMatchObject({ groupId: 'group-1' });

        await manager.acceptGroupUpdate(toPresenceUpdate(first, 2, ['self']));

        expect(groupPeerLedger.resolveSignalRoomOfPeer('peer-a')).toMatchObject({ groupId: 'group-2' });
    });

    it('dials a peer only through a room of the page\'s own application and workspace, whose name its signals carry', async () => {
        const { connection, manager, groupPeerLedger, acceptedOverlayCache } = createRoomScopeScenario();
        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({
                groupId: 'other-room',
                membershipVersion: 1,
                memberSessionIds: ['self', 'peer-a', 'peer-b'],
                workspaceId: 'workspace-2'
            })
        );
        expect(connection.knownPeerIds()).toEqual([]);
        expect(groupPeerLedger.isPeerDialAllowedByAnyGroup('peer-a')).toBe(false);
        expect(groupPeerLedger.ownerGroupsOfPeer('peer-a')).toEqual(['other-room']);

        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'own-room', membershipVersion: 1, memberSessionIds: ['self', 'peer-a'] })
        );

        expect(connection.knownPeerIds()).toEqual(['peer-a']);
        expect(groupPeerLedger.resolveSignalRoomOfPeer('peer-a')).toMatchObject({ groupId: 'own-room' });
    });

    it('drops its dial to a peer once only a room of another workspace still wants it', async () => {
        const { connection, manager, acceptedOverlayCache } = createRoomScopeScenario();
        const ownRoom = createGroupSnapshot({ groupId: 'own-room', membershipVersion: 1, memberSessionIds: ['self', 'peer-a'] });
        const otherRoom = createGroupSnapshot({
            groupId: 'other-room',
            membershipVersion: 1,
            memberSessionIds: ['self', 'peer-a'],
            workspaceId: 'workspace-2'
        });
        await acceptActiveLayoutGroup(manager, acceptedOverlayCache, ownRoom);
        await acceptActiveLayoutGroup(manager, acceptedOverlayCache, otherRoom);
        expect(connection.service.inFlightPeerIds()).toEqual(['peer-a']);

        await manager.delete(ownRoom.group);

        expect(connection.service.inFlightPeerIds()).toEqual([]);
    });

    it('reports group-scoped desired and connectable peers', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('self', ['peer-orphan']);
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const groupPeerLedger = createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, {
            overlayTransitionGraceMs: 0
        });
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            groupPeerLedger,
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );

        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: ['self', 'peer-a', 'peer-b'] })
        );
        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-2', membershipVersion: 1, memberSessionIds: ['self', 'peer-a', 'peer-c'] })
        );

        expect(rtcQBox.knownPeerIds().sort()).toEqual(['peer-a', 'peer-b', 'peer-c']);
        expect(groupPeerLedger.ownerGroupsOfPeer('peer-a')).toEqual(['group-1', 'group-2']);
        expect(groupPeerLedger.isPeerDialAllowedByAnyGroup('peer-b')).toBe(true);
        // A signal names the first room that allows dialing its peer, in its full scope.
        expect(groupPeerLedger.resolveSignalRoomOfPeer('peer-a')).toMatchObject({ groupId: 'group-1' });
        expect(groupPeerLedger.resolveSignalRoomOfPeer('peer-c')).toMatchObject({ groupId: 'group-2' });
        expect(groupPeerLedger.resolveSignalRoomOfPeer('peer-unknown')).toBeUndefined();

        expect(manager.state()).toEqual({
            groupIds: ['group-1', 'group-2'],
            desiredPeerIds: ['peer-a', 'peer-b', 'peer-c'],
            connectablePeerIds: ['peer-a', 'peer-b', 'peer-c'],
            peerIdsWithNoReconnectableLanes: ['peer-a', 'peer-b', 'peer-c'],
            peerOwners: new Map([
                ['peer-a', ['group-1', 'group-2']],
                ['peer-b', ['group-1']],
                ['peer-c', ['group-2']]
            ])
        });
    });

    it('updates cached peer owners after group membership changes', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('self');
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const groupPeerLedger = createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, {
            overlayTransitionGraceMs: 0
        });
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            groupPeerLedger,
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );

        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: ['self', 'peer-a'] })
        );

        expect(groupPeerLedger.ownerGroupsOfPeer('peer-a')).toEqual(['group-1']);
        expect(groupPeerLedger.isPeerDialAllowedByAnyGroup('peer-b')).toBe(false);

        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-1', membershipVersion: 2, memberSessionIds: ['self', 'peer-b'] })
        );

        expect(groupPeerLedger.ownerGroupsOfPeer('peer-a')).toEqual([]);
        expect(groupPeerLedger.ownerGroupsOfPeer('peer-b')).toEqual(['group-1']);
        expect(groupPeerLedger.isPeerDialAllowedByAnyGroup('peer-b')).toBe(true);
    });

    it('does not duplicate reconciliations once sync start records a peer', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('self');
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, { overlayTransitionGraceMs: 0 }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );

        const first = acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: ['self', 'peer-a'] })
        );
        const second = manager.ensureAllGroupsConnected();
        const third = manager.ensureAllGroupsConnected();

        await Promise.all([first, second, third]);

        expect(rtcQBox.peerIdsWithNoReconnectableLanes()).toEqual(['peer-a']);
    });

    it('tracks same group id snapshots from different workspaces independently', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('self');
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const groupPeerLedger = createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, {
            overlayTransitionGraceMs: 0
        });
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            groupPeerLedger,
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );

        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({
                groupId: 'shared-room',
                membershipVersion: 1,
                memberSessionIds: ['self', 'peer-a'],
                workspaceId: 'workspace-1'
            })
        );
        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({
                groupId: 'shared-room',
                membershipVersion: 1,
                memberSessionIds: ['self', 'peer-b'],
                workspaceId: 'workspace-2'
            })
        );

        expect(groupPeerLedger.size()).toBe(2);
        expect(rtcQBox.knownPeerIds()).toEqual(['peer-a']);
        expect(groupPeerLedger.ownerGroupsOfPeer('peer-a')).toEqual(['shared-room']);
        expect(groupPeerLedger.ownerGroupsOfPeer('peer-b')).toEqual(['shared-room']);
    });

    it('deletes only the matching scoped group when same group id exists in multiple workspaces', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('self');
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const groupPeerLedger = createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, {
            overlayTransitionGraceMs: 0
        });
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            groupPeerLedger,
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );
        const ownWorkspace = createGroupSnapshot({
            groupId: 'shared-room',
            membershipVersion: 1,
            memberSessionIds: ['self', 'peer-a'],
            workspaceId: 'workspace-1'
        });
        const otherWorkspace = createGroupSnapshot({
            groupId: 'shared-room',
            membershipVersion: 1,
            memberSessionIds: ['self', 'peer-b'],
            workspaceId: 'workspace-2'
        });

        await acceptActiveLayoutGroup(manager, acceptedOverlayCache, ownWorkspace);
        await acceptActiveLayoutGroup(manager, acceptedOverlayCache, otherWorkspace);
        expect(rtcQBox.knownPeerIds()).toEqual(['peer-a']);

        await expect(manager.delete(ownWorkspace.group)).resolves.toBe(true);

        expect(groupPeerLedger.size()).toBe(1);
        expect(rtcQBox.knownPeerIds()).toEqual([]);
        expect(groupPeerLedger.getIfPresent(ownWorkspace.group)).toBeUndefined();
        expect(groupPeerLedger.getIfPresent(otherWorkspace.group)?.targetPeerIds()).toEqual(['peer-b']);
        expect(groupPeerLedger.ownerGroupsOfPeer('peer-b')).toEqual(['shared-room']);
    });

    it('disconnects peers when groups are deleted or cleared', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('self');
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const groupPeerLedger = createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, {
            overlayTransitionGraceMs: 0
        });
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            groupPeerLedger,
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );

        const group1 = createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: ['self', 'peer-a'] });
        await acceptActiveLayoutGroup(manager, acceptedOverlayCache, group1);

        expect(rtcQBox.peerIdsWithNoReconnectableLanes()).toEqual(['peer-a']);

        await expect(manager.delete(group1.group)).resolves.toBe(true);
        expect(rtcQBox.peerIdsWithNoReconnectableLanes()).toEqual([]);

        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-2', membershipVersion: 1, memberSessionIds: ['self', 'peer-a'] })
        );
        expect(rtcQBox.peerIdsWithNoReconnectableLanes()).toEqual(['peer-a']);

        await manager.clear();

        expect(groupPeerLedger.size()).toBe(0);
        expect(rtcQBox.peerIdsWithNoReconnectableLanes()).toEqual([]);
    });

    it('disconnects stale known peers when they leave all groups', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('self', ['peer-a']);
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, { overlayTransitionGraceMs: 0 }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );

        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: ['self', 'peer-a'] })
        );

        rtcQBox.markReconnectable('peer-a');
        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-1', membershipVersion: 2, memberSessionIds: ['self'] })
        );

        expect(rtcQBox.knownPeerIds()).toEqual([]);
        expect(rtcQBox.peerIdsWithNoReconnectableLanes()).toEqual([]);
    });

    it('retains left-room peers below the inactive connection budget', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('self');
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const groupPeerLedger = createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, {
            maxPeerConnections: 10,
            overlayTransitionGraceMs: 0
        });
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            groupPeerLedger,
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );

        const group = createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: ['self', 'peer-a'] });
        await acceptActiveLayoutGroup(manager, acceptedOverlayCache, group);

        await expect(manager.delete(group.group, { retainConnections: true }))
            .resolves.toBe(true);

        expect(groupPeerLedger.size()).toBe(0);
        expect(rtcQBox.knownPeerIds()).toEqual(['peer-a']);
    });

    it('evicts the oldest retained inactive peers when the connection budget is exceeded', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('self');
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, {
                maxPeerConnections: 5,
                overlayTransitionGraceMs: 0
            }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );
        const retainedPeerIds = ['peer-a', 'peer-b', 'peer-c', 'peer-d', 'peer-e'];

        const oldGroup = createGroupSnapshot({
            groupId: 'group-1',
            membershipVersion: 1,
            memberSessionIds: [
                'self',
                ...retainedPeerIds
            ]
        });
        await acceptActiveLayoutGroup(manager, acceptedOverlayCache, oldGroup);
        await manager.delete(oldGroup.group, { retainConnections: true });

        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-2', membershipVersion: 1, memberSessionIds: ['self', 'peer-f'] })
        );

        expect(rtcQBox.knownPeerIds().sort()).toEqual([
            'peer-b',
            'peer-c',
            'peer-d',
            'peer-e',
            'peer-f'
        ]);
    });

    it('selects at most the configured RTT reporting peers from bootstrap room peers', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('local');
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache }, { maxPeerConnections: 10, overlayTransitionGraceMs: 0 }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );

        await manager.acceptGroupUpdate(
            createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: ['local', 'peer-a', 'peer-b', 'peer-c', 'peer-d'] })
        );

        const selected = manager.rttReportingPeerIds({ degreeLimit: 2 });

        expect(selected).toHaveLength(2);
        expect(selected).not.toContain('local');
    });

    it('assigns an RTT pair to only the canonical browser reporter', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const sessionAManager = new WebRtcGroupManager(
            createRtcConnectionHarness('session-a').service,
            createTestGroupPeerLedger(createRtcConnectionHarness('session-a').service.input.sessionId, { groupCache }, {
                maxPeerConnections: 10,
                overlayTransitionGraceMs: 0
            }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );
        const sessionBManager = new WebRtcGroupManager(
            createRtcConnectionHarness('session-b').service,
            createTestGroupPeerLedger(createRtcConnectionHarness('session-b').service.input.sessionId, { groupCache }, {
                maxPeerConnections: 10,
                overlayTransitionGraceMs: 0
            }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );
        const group = createGroupSnapshot({
            groupId: 'group-1',
            membershipVersion: 1,
            memberSessionIds: [
                'session-a',
                'session-b'
            ]
        });

        await sessionAManager.acceptGroupUpdate(group);
        await sessionBManager.acceptGroupUpdate(group);

        expect(sessionAManager.rttReportingPeerIds({ degreeLimit: 1 }))
            .toEqual(['session-b']);
        expect(sessionBManager.rttReportingPeerIds({ degreeLimit: 1 }))
            .toEqual([]);
    });

    it('prefers overlay next hops for RTT reporting selection', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const plannedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const rtcQBox = createRtcConnectionHarness('local');
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, {
                groupCache,
                plannedOverlayCache
            }, { maxPeerConnections: 10, overlayTransitionGraceMs: 0 }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );
        const group = createGroupSnapshot({
            groupId: 'group-1',
            membershipVersion: 1,
            memberSessionIds: [
                'local',
                'peer-a',
                'peer-b',
                'peer-c'
            ]
        });

        plannedOverlayCache.set(toScopedOverlayId(group.group), {
            ...createOverlayInfo(group, ['peer-c']),
            degreeLimit: 1
        });
        await manager.acceptGroupUpdate(group);

        expect(manager.rttReportingPeerIds({ degreeLimit: 1 })).toEqual(['peer-c']);
    });

    it('uses complete star overlays for RTT bootstrap selection', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const plannedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const rtcQBox = createRtcConnectionHarness('local');
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, {
                groupCache,
                plannedOverlayCache
            }, { maxPeerConnections: 10, overlayTransitionGraceMs: 0 }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );
        const group = createGroupSnapshot({
            groupId: 'group-1',
            membershipVersion: 1,
            memberSessionIds: [
                'local',
                'peer-a',
                'peer-b',
                'peer-c'
            ]
        });

        plannedOverlayCache.set(toScopedOverlayId(group.group), {
            ...createOverlayInfo(group, ['peer-a']),
            topology: 'star'
        });
        await manager.acceptGroupUpdate(group);

        expect(manager.rttReportingPeerIds({ degreeLimit: 1 })).toEqual(['peer-a']);
    });

    it('uses server-compatible per-group bootstrap candidates for RTT reporting', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('local');
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache }, { maxPeerConnections: 10, overlayTransitionGraceMs: 0 }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );

        await manager.acceptGroupUpdate(
            createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: ['local', 'peer-a', 'peer-b', 'peer-c'] })
        );
        await manager.acceptGroupUpdate(
            createGroupSnapshot({ groupId: 'group-2', membershipVersion: 1, memberSessionIds: ['local', 'peer-ax', 'peer-bx', 'peer-cx'] })
        );

        const selected = manager.rttReportingPeerIds({ degreeLimit: 1 });

        expect(selected).toHaveLength(1);
        expect(selected).not.toContain('peer-cx');
        expect(['peer-b', 'peer-c', 'peer-bx']).toContain(selected[0]);
    });

    it('does not report RTT peers rejected by another shared active group', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('local');
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache }, { maxPeerConnections: 10, overlayTransitionGraceMs: 0 }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );

        await manager.acceptGroupUpdate(
            createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: ['local', 'peer-a', 'peer-b', 'peer-c'] })
        );
        await manager.acceptGroupUpdate(
            createGroupSnapshot({ groupId: 'group-2', membershipVersion: 1, memberSessionIds: ['local', 'peer-a', 'peer-b', 'peer-c'] })
        );

        expect(manager.rttReportingPeerIds({ degreeLimit: 1 })).toEqual([]);
    });

    it('uses overlay degree limit as RTT reporting fallback', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const plannedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const rtcQBox = createRtcConnectionHarness('local');
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, {
                groupCache,
                plannedOverlayCache
            }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );
        const group = createGroupSnapshot({
            groupId: 'group-1',
            membershipVersion: 1,
            memberSessionIds: [
                'local',
                'peer-a',
                'peer-b',
                'peer-c'
            ]
        });

        plannedOverlayCache.set(
            toScopedOverlayId(group.group),
            {
                ...createOverlayInfo(group, ['peer-a', 'peer-b', 'peer-c']),
                degreeLimit: 2
            }
        );
        await manager.acceptGroupUpdate(group);

        expect(manager.rttReportingPeerIds()).toHaveLength(2);
    });

    it('uses overlay next hops as desired RTC peers when topology is available', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const rtcQBox = createRtcConnectionHarness('self');
        const groupPeerLedger = createTestGroupPeerLedger(rtcQBox.service.input.sessionId, {
            groupCache,
            acceptedOverlayCache
        }, { maxPeerConnections: 10, overlayTransitionGraceMs: 0 });
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            groupPeerLedger,
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );
        const group = createGroupSnapshot({
            groupId: 'group-1',
            membershipVersion: 1,
            memberSessionIds: [
                'self',
                'peer-a',
                'peer-b',
                'peer-c'
            ]
        });
        const overlayId = toScopedOverlayId(group.group);

        acceptedOverlayCache.set(overlayId, createOverlayInfo(group, ['peer-a']));

        await manager.acceptGroupUpdate(group);

        expect(rtcQBox.knownPeerIds()).toEqual(['peer-a']);
        expect(manager.state().desiredPeerIds).toEqual(['peer-a']);
        expect(groupPeerLedger.ownerGroupsOfPeer('peer-a')).toEqual(['group-1']);
        expect(groupPeerLedger.ownerGroupsOfPeer('peer-b')).toEqual([]);

        acceptedOverlayCache.set(overlayId, createOverlayInfo(group, ['peer-b'], 2));
        await manager.notifyOverlayTopologyChanged();

        expect(rtcQBox.knownPeerIds()).toEqual(['peer-b']);
        expect(manager.state().desiredPeerIds).toEqual(['peer-b']);
        expect(groupPeerLedger.ownerGroupsOfPeer('peer-a')).toEqual([]);
        expect(groupPeerLedger.ownerGroupsOfPeer('peer-b')).toEqual(['group-1']);
    });

    it('counts reconcile runs, connects, and disconnects in diagnostics', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('self', ['peer-orphan']);
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, { overlayTransitionGraceMs: 0 }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );

        expect(manager.readDiagnostics()).toEqual({
            reconcileRunCount: 0,
            reconcileAwaitedInFlightCount: 0,
            reconcileCoalescedRerunCount: 0,
            lastDesiredPeerCount: 0,
            connectAttemptCount: 0,
            connectFailureCount: 0,
            connectDeferredBudgetCount: 0,
            connectDeferredPacingCount: 0,
            disconnectCount: 0,
            retainedCreatedCount: 0,
            retainedExpiredCount: 0,
            retainedEvictionCount: 0
        });

        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: ['self', 'peer-a', 'peer-b'] })
        );

        const afterFirstReconcile = manager.readDiagnostics();
        expect(afterFirstReconcile.reconcileRunCount).toBe(1);
        expect(afterFirstReconcile.lastDesiredPeerCount).toBe(2);
        expect(afterFirstReconcile.connectAttemptCount).toBe(2);
        expect(afterFirstReconcile.connectFailureCount).toBe(0);
        expect(afterFirstReconcile.disconnectCount).toBe(1);

        const first = manager.ensureAllGroupsConnected();
        const second = manager.ensureAllGroupsConnected();
        await Promise.all([first, second]);

        const afterConcurrentReconcile = manager.readDiagnostics();
        // The concurrent trigger is coalesced, not lost: the awaiting caller
        // re-runs once against the newest state after the in-flight run.
        expect(afterConcurrentReconcile.reconcileRunCount).toBe(3);
        expect(afterConcurrentReconcile.reconcileAwaitedInFlightCount).toBe(1);
        // Re-ensuring a peer whose setup is still in flight starts no new attempt.
        expect(afterConcurrentReconcile.connectAttemptCount).toBe(2);

        manager.resetDiagnostics();
        expect(manager.readDiagnostics().reconcileRunCount).toBe(0);
    });

    it('caps outbound dials at the connection budget and counts deferrals', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('self');
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, {
                maxPeerConnections: 5,
                overlayTransitionGraceMs: 0
            }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );
        const peerIds = Array.from({ length: 8 }, (_, index) => `peer-${index}`);

        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: ['self', ...peerIds] })
        );

        expect(rtcQBox.knownPeerIds()).toHaveLength(5);
        expect(manager.readDiagnostics().connectDeferredBudgetCount).toBe(3);
    });

    it('does not spend the dial budget on peers without a selected accepted layout', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const rtcQBox = createRtcConnectionHarness('self');
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, {
                groupCache,
                acceptedOverlayCache
            }, { maxPeerConnections: 5, overlayTransitionGraceMs: 0 }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );
        const bootstrapPeerIds = Array.from(
            { length: 6 },
            (_, index) => `peer-x${index + 1}`
        );
        const bootstrapGroup = createGroupSnapshot({
            groupId: 'group-boot',
            membershipVersion: 1,
            memberSessionIds: [
                'self',
                ...bootstrapPeerIds
            ]
        });
        const serverGroup = createGroupSnapshot({
            groupId: 'group-server',
            membershipVersion: 1,
            memberSessionIds: [
                'self',
                'peer-s1'
            ]
        });
        acceptedOverlayCache.set(
            toScopedOverlayId(serverGroup.group),
            createOverlayInfo(serverGroup, ['peer-s1'])
        );

        await manager.acceptGroupUpdate(serverGroup);
        await manager.acceptGroupUpdate(bootstrapGroup);

        expect(rtcQBox.knownPeerIds()).toEqual(['peer-s1']);
        expect(manager.readDiagnostics().connectDeferredBudgetCount).toBe(0);
    });

    it('frees a pacing slot at once when an admitted dial starts nothing', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createSimulatedRtcConnections('self', () => true, {
            ...UNGATED_TEST_PEER_ADMISSION,
            decideOutbound: ({ peerId }) => peerId !== 'peer-denied'
        });
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, { overlayTransitionGraceMs: 0 }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );

        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({
                groupId: 'group-1',
                membershipVersion: 1,
                memberSessionIds: ['self', 'peer-denied', 'peer-b'],
                maxConcurrentEdgeSetups: 1
            })
        );

        expect(rtcQBox.service.knownPeerIds()).toEqual(['peer-b']);
        expect(manager.readDiagnostics()).toMatchObject({ connectFailureCount: 1, connectDeferredPacingCount: 0 });
    });

    it('charges a known peer whose connection died as the new setup its re-dial starts', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('self');
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, { overlayTransitionGraceMs: 0 }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );
        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({
                groupId: 'group-1',
                membershipVersion: 1,
                memberSessionIds: ['self', 'peer-a', 'peer-b'],
                maxConcurrentEdgeSetups: 1
            })
        );
        expect(rtcQBox.knownPeerIds()).toEqual(['peer-a']);
        rtcQBox.nativePeer('peer-a').connectionState = 'failed';
        expect(rtcQBox.service.inFlightPeerIds()).toEqual([]);

        await manager.ensureAllGroupsConnected();

        expect(rtcQBox.knownPeerIds()).toEqual(['peer-a']);
        expect(rtcQBox.service.inFlightPeerIds()).toEqual(['peer-a']);
        expect(manager.readDiagnostics()).toMatchObject({ connectAttemptCount: 2, connectDeferredPacingCount: 2 });
    });

    it('never lets a paced peer hold a connection-budget slot an idle group could use', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('self');
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, {
                maxPeerConnections: 5,
                overlayTransitionGraceMs: 0
            }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );
        const idlePeerIds = ['peer-k1', 'peer-k2', 'peer-k3', 'peer-c'];
        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({
                groupId: 'group-saturated',
                membershipVersion: 1,
                memberSessionIds: ['self', 'peer-s', 'peer-a'],
                maxConcurrentEdgeSetups: 1
            })
        );
        expect(rtcQBox.knownPeerIds()).toEqual(['peer-s']);

        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-idle', membershipVersion: 1, memberSessionIds: ['self', ...idlePeerIds] })
        );

        // Four connection slots remain; the paced peer-a consumes none of them.
        expect(rtcQBox.knownPeerIds()).toEqual(['peer-s', ...idlePeerIds]);
        expect(manager.readDiagnostics()).toMatchObject({ connectDeferredBudgetCount: 0 });
    });

    it('counts connect failures in diagnostics', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const failingService = createSimulatedRtcConnections('self', () => {
            throw new Error('dial failed');
        }).service;
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const manager = new WebRtcGroupManager(
            failingService,
            createTestGroupPeerLedger(failingService.input.sessionId, { groupCache, acceptedOverlayCache }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );

        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: ['self', 'peer-a'] })
        );

        const diagnostics = manager.readDiagnostics();
        expect(diagnostics.connectAttemptCount).toBe(1);
        expect(diagnostics.connectFailureCount).toBe(1);
    });

    it('counts retained peer evictions in diagnostics', async () => {
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const rtcQBox = createRtcConnectionHarness('self', [], () => false);
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const manager = new WebRtcGroupManager(
            rtcQBox.service,
            createTestGroupPeerLedger(rtcQBox.service.input.sessionId, { groupCache, acceptedOverlayCache }, {
                maxPeerConnections: 5,
                overlayTransitionGraceMs: 0
            }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
        );
        const retainedPeerIds = ['peer-a', 'peer-b', 'peer-c', 'peer-d'];
        const replacementPeerIds = ['peer-e', 'peer-f', 'peer-g'];

        const oldGroup = createGroupSnapshot({
            groupId: 'group-1',
            membershipVersion: 1,
            memberSessionIds: [
                'self',
                ...retainedPeerIds
            ]
        });
        await acceptActiveLayoutGroup(manager, acceptedOverlayCache, oldGroup);
        expect(rtcQBox.knownPeerIds()).toHaveLength(4);
        await manager.delete(oldGroup.group, { retainConnections: true });

        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-2', membershipVersion: 1, memberSessionIds: ['self', ...replacementPeerIds] })
        );

        const diagnostics = manager.readDiagnostics();
        expect(diagnostics.retainedEvictionCount).toBe(2);
        expect(rtcQBox.knownPeerIds()).toHaveLength(5);
    });
});

interface AcceptedPresenceScenario {
    readonly connection: RtcConnectionHarness;
    readonly manager: WebRtcGroupManager;
    readonly groupPeerLedger: WebRtcGroupPeerLedger;
    readonly group: GroupSnapshot;
}

interface RoomScopeScenario {
    readonly connection: RtcConnectionHarness;
    readonly manager: WebRtcGroupManager;
    readonly groupPeerLedger: WebRtcGroupPeerLedger;
    readonly acceptedOverlayCache: LatestRepository<string, OverlayInfo>;
}

/** A page in no room yet, whose server connection is authenticated in the ledger fixture's application and workspace. */
function createRoomScopeScenario(sessionId = 'self'): RoomScopeScenario {
    const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
    const connection = createRtcConnectionHarness(sessionId);
    const groupPeerLedger = createTestGroupPeerLedger(connection.service.input.sessionId, {
        groupCache: new LatestRepository<string, GroupSnapshot>(),
        acceptedOverlayCache
    }, { overlayTransitionGraceMs: 0 });
    const manager = new WebRtcGroupManager(
        connection.service,
        groupPeerLedger,
        { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
    );
    return { connection, manager, groupPeerLedger, acceptedOverlayCache };
}

async function createAcceptedPresenceScenario(
    sessionId: string,
    peerIds: readonly string[]
): Promise<AcceptedPresenceScenario> {
    const { connection, manager, groupPeerLedger, acceptedOverlayCache } = createRoomScopeScenario(sessionId);
    const group = createGroupSnapshot({ groupId: 'room', membershipVersion: 1, memberSessionIds: [sessionId, ...peerIds] });
    await acceptActiveLayoutGroup(manager, acceptedOverlayCache, group);
    return { connection, manager, groupPeerLedger, group };
}

function toPresenceUpdate(
    group: GroupSnapshot,
    presenceRevision: number,
    presentSessionIds: readonly string[]
): GroupSnapshot {
    const activeSessions = group.activeSessions.filter((session) => presentSessionIds.includes(session.sessionId));
    return {
        ...group,
        group: { ...group.group, presenceVersion: presenceRevision },
        causalRevision: { groupRevision: group.causalRevision.groupRevision, presenceRevision },
        activeSessions,
        onlineMemberCount: activeSessions.length
    };
}

interface ReconciledPeerSelectionObservation extends WebRtcGroupPeerSelection {
    readonly knownPeerIds: readonly string[];
}
