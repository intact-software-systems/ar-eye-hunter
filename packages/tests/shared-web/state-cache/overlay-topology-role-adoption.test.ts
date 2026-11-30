import { DeferredOverlayTopologies } from '@shared-web/browser/state-cache/deferred-overlay-topologies.ts';
import {
    adoptDeferredOverlayTopology,
    adoptOverlayTopology
} from '@shared-web/browser/state-cache/overlay-topology-message-dispatch.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { toGroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupSnapshot, GroupStateCausalRevision } from '@shared/api/group-types.ts';
import { toOverlayInfoForSession, type RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import * as groupStateSnapshotsRepository from '@shared/repository/group-state-snapshots-repository.ts';
import {
    findAcceptedOverlayById,
    findPlannedOverlayById,
    onAcceptedOverlayChange,
    readableLayoutTransitionsCache,
    resetOverlayAdoptionDiagnostics,
    setAcceptedOverlayById,
    setOverlayAdoptionDiagnosticsSink,
    setPlannedOverlayById,
    waitForPlannedOverlayChangesIdle
} from '@shared/repository/overlays-repository.ts';
import {
    acceptGroupSnapshotRemoval,
    acceptGroupSnapshotUpdate,
    type GroupSnapshotRtcSyncPort
} from '@shared/services/group-snapshot-rtc-sync.ts';
import type { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';
// dprint-ignore
import {
    beforeEach,
    describe,
    expect,
    it
} from 'vitest';

import { configureTestCacheRepositories } from '../../configure-test-cache-repositories.ts';
import { createTestGroup } from '../../create-test-group.ts';

const ADOPTION_EPOCH_MS = 42_000;

describe('browser overlay topology role adoption', () => {
    let deferredTopologies: DeferredOverlayTopologies;
    // Mirrors the state-cache observer: cache write, RTC sync, then the deferred layout re-attempt.
    async function acceptObservedSnapshot(
        snapshot: GroupSnapshot,
        manager: ReturnType<typeof webRtcGroupManager>
    ): Promise<void> {
        groupStateSnapshotsRepository.setGroupStateSnapshot(snapshot);
        await acceptGroupSnapshotUpdate(snapshot, manager, { localSessionId: 'session-a', bootstrapDegree: 5 });
        await adoptDeferredOverlayTopology({
            groupRef: snapshot.group,
            sessionId: 'session-a',
            webRtcGroupManager: manager,
            deferredTopologies
        });
    }

    async function adoptPublication(
        topology: RallarOverlayTopologySnapshot,
        manager: ReturnType<typeof webRtcGroupManager>
    ): ReturnType<typeof adoptOverlayTopology> {
        return await adoptOverlayTopology({
            topology,
            sessionId: 'session-a',
            deferredTopologies,
            webRtcGroupManager: manager,
            adoption: 'publication'
        });
    }

    beforeEach(() => {
        deferredTopologies = new DeferredOverlayTopologies();
        configureTestCacheRepositories(undefined, () => ADOPTION_EPOCH_MS);
        resetOverlayAdoptionDiagnostics();
        setOverlayAdoptionDiagnosticsSink(undefined);
    });

    it('allows a planned publication that does not name the own session before the group has ever been observed', async () => {
        const group = groupSnapshot(1, undefined, ['session-b', 'session-c']);
        const topology = topologySnapshot(
            group,
            { groupRevision: 2, presenceRevision: 2 },
            2
        );

        await expect(adoptOverlayTopology({
            topology,
            sessionId: 'session-a',
            deferredTopologies,
            webRtcGroupManager: webRtcGroupManager(),
            adoption: 'publication'
        })).resolves.toMatchObject({
            role: 'planned',
            changed: true
        });
        expect(findPlannedOverlayById(topology.overlayId)?.overlayVersion).toBe(2);
    });

    it('holds a layout that beats the own join response and accepts it once the group names it', async () => {
        const manager = webRtcGroupManager();
        const layout = topologySnapshot(
            groupAt({ groupRevision: 33, presenceRevision: 17 }),
            { groupRevision: 33, presenceRevision: 17 },
            2
        );
        await adoptOverlayTopology({
            topology: layout,
            sessionId: 'session-a',
            deferredTopologies,
            webRtcGroupManager: manager,
            adoption: 'publication'
        });

        // The join response predates the own presence; the next snapshot names it.
        await acceptObservedSnapshot(groupAt({ groupRevision: 33, presenceRevision: 16 }, undefined, ['session-b', 'session-c']), manager);
        await acceptObservedSnapshot(groupAt({ groupRevision: 33, presenceRevision: 17 }), manager);
        await acceptObservedSnapshot(groupAt({ groupRevision: 34, presenceRevision: 17 }, toGroupLayoutIdentity(layout)), manager);

        expect(findAcceptedOverlayById(layout.overlayId)).toEqual(toOverlayInfoForSession(layout, 'session-a'));
    });

    it('accepts a layout deferred behind a join response that arrived first', async () => {
        const manager = webRtcGroupManager();
        const layout = topologySnapshot(
            groupAt({ groupRevision: 33, presenceRevision: 17 }),
            { groupRevision: 33, presenceRevision: 17 },
            2
        );
        await acceptObservedSnapshot(groupAt({ groupRevision: 33, presenceRevision: 16 }, undefined, ['session-b', 'session-c']), manager);
        await adoptOverlayTopology({
            topology: layout,
            sessionId: 'session-a',
            deferredTopologies,
            webRtcGroupManager: manager,
            adoption: 'publication'
        });

        await acceptObservedSnapshot(groupAt({ groupRevision: 33, presenceRevision: 17 }), manager);
        await acceptObservedSnapshot(groupAt({ groupRevision: 34, presenceRevision: 17 }, toGroupLayoutIdentity(layout)), manager);

        expect(findAcceptedOverlayById(layout.overlayId)).toEqual(toOverlayInfoForSession(layout, 'session-a'));
    });

    it.each(['publication', 'current-state'] as const)(
        'retires a producer-shaped same-tuple plan through %s and rejects its delayed active copy',
        async (adoption) => {
            const group = groupSnapshot(1);
            const active = topologySnapshot(group, { groupRevision: 2, presenceRevision: 2 }, 2);
            const removed: RallarOverlayTopologySnapshot = {
                ...active,
                state: 'removed',
                nextHopsBySessionId: { 'session-a': [], 'session-b': [] }
            };
            const manager = webRtcGroupManager();
            groupStateSnapshotsRepository.setGroupStateSnapshot(group);
            for (const topology of [active, removed]) {
                await expect(adoptOverlayTopology({
                    topology,
                    sessionId: 'session-a',
                    deferredTopologies,
                    webRtcGroupManager: manager,
                    adoption
                })).resolves.toMatchObject({ role: 'planned', changed: true });
            }
            expect(findPlannedOverlayById(active.overlayId)).toBeUndefined();
            await expect(adoptOverlayTopology({
                topology: active,
                sessionId: 'session-a',
                deferredTopologies,
                webRtcGroupManager: manager,
                adoption
            })).resolves.toMatchObject({ outcome: 'dominated-dropped', changed: false });
            expect(findPlannedOverlayById(active.overlayId)).toBeUndefined();
        }
    );

    it('promotes a publication-first planned layout when the group snapshot accepts its full identity', async () => {
        const initialGroup = groupSnapshot(1);
        const topology = topologySnapshot(initialGroup, { groupRevision: 2, presenceRevision: 2 }, 3);
        const manager = webRtcGroupManager();
        groupStateSnapshotsRepository.setGroupStateSnapshot(initialGroup);

        const publication = await adoptOverlayTopology({
            topology,
            sessionId: 'session-a',
            deferredTopologies,
            webRtcGroupManager: manager,
            adoption: 'publication'
        });

        expect(publication).toMatchObject({ role: 'planned', changed: true });
        expect(findPlannedOverlayById(topology.overlayId)?.overlayVersion).toBe(3);
        expect(findAcceptedOverlayById(topology.overlayId)).toBeUndefined();

        const acceptedGroup = groupSnapshot(2, toGroupLayoutIdentity(topology));
        groupStateSnapshotsRepository.setGroupStateSnapshot(acceptedGroup);
        await acceptGroupSnapshotUpdate(
            acceptedGroup,
            manager,
            { localSessionId: 'session-a', bootstrapDegree: 5 }
        );

        expect(findPlannedOverlayById(topology.overlayId)).toBeUndefined();
        expect(findAcceptedOverlayById(topology.overlayId)?.overlayVersion).toBe(3);
    });

    it('updates RTC group ownership before publishing a promoted accepted layout to browser observers', async () => {
        const initialGroup = groupSnapshot(1);
        const topology = topologySnapshot(
            initialGroup,
            { groupRevision: 2, presenceRevision: 2 },
            3
        );
        const acceptedGroup = groupSnapshot(2, toGroupLayoutIdentity(topology));
        const order: string[] = [];
        const manager = {
            ...webRtcGroupManager(),
            acceptGroupUpdate: async () => {
                order.push('rtc-group-updated');
            }
        };
        groupStateSnapshotsRepository.setGroupStateSnapshot(acceptedGroup);
        setPlannedOverlayById(
            topology.overlayId,
            toOverlayInfoForSession(topology, 'session-a')
        );
        await waitForPlannedOverlayChangesIdle();
        const unsubscribe = onAcceptedOverlayChange(() => {
            order.push('browser-observer');
        });

        await acceptGroupSnapshotUpdate(
            acceptedGroup,
            manager,
            { localSessionId: 'session-a', bootstrapDegree: 5 }
        );
        unsubscribe();

        expect(order).toEqual(['rtc-group-updated', 'browser-observer']);
    });

    it('writes a group-snapshot-first publication directly to accepted', async () => {
        const group = groupSnapshot(2);
        const topology = topologySnapshot(group, { groupRevision: 2, presenceRevision: 2 }, 3);
        const acceptedGroup = groupSnapshot(2, toGroupLayoutIdentity(topology));
        const manager = webRtcGroupManager();
        groupStateSnapshotsRepository.setGroupStateSnapshot(acceptedGroup);
        await acceptGroupSnapshotUpdate(
            acceptedGroup,
            manager,
            { localSessionId: 'session-a', bootstrapDegree: 5 }
        );

        const publication = await adoptOverlayTopology({
            topology,
            sessionId: 'session-a',
            deferredTopologies,
            webRtcGroupManager: manager,
            adoption: 'publication'
        });

        expect(publication).toMatchObject({ role: 'accepted', changed: true });
        expect(findAcceptedOverlayById(topology.overlayId)?.overlayVersion).toBe(3);
        expect(findPlannedOverlayById(topology.overlayId)?.provenance).toBe('bootstrap');
    });

    it('adopting a published accepted layout records the layout it replaced', async () => {
        const group = groupSnapshot(2);
        const held = topologyOverlay(group, ['session-b'], 1);
        const topology = topologySnapshot(group, { groupRevision: 2, presenceRevision: 2 }, 3);
        const acceptedGroup = groupSnapshot(2, toGroupLayoutIdentity(topology));
        setAcceptedOverlayById(held.overlayId, held);
        groupStateSnapshotsRepository.setGroupStateSnapshot(acceptedGroup);

        const publication = await adoptOverlayTopology({
            topology,
            sessionId: 'session-a',
            deferredTopologies,
            webRtcGroupManager: webRtcGroupManager(),
            adoption: 'publication'
        });

        expect(publication).toMatchObject({ role: 'accepted', outcome: 'adopted', changed: true });
        expect(readableLayoutTransitionsCache().read(topology.overlayId)).toEqual([{
            replaced: held,
            replacedBy: toGroupLayoutIdentity(topology),
            replacedAtEpochMs: ADOPTION_EPOCH_MS
        }]);
    });

    // A draining session is still an active member, so it takes the layout planned without it and keeps relaying
    // over the one that layout replaced.
    it('a draining own session adopts the accepted layout that leaves it out and records the layout it replaced', async () => {
        const group = toDrainingSnapshot(groupSnapshot(2), 'session-a');
        const held = topologyOverlay(group, ['session-b'], 1);
        const topology: RallarOverlayTopologySnapshot = {
            ...topologySnapshot(group, { groupRevision: 2, presenceRevision: 2 }, 3),
            activeSessionIds: ['session-b', 'session-c'],
            nextHopsBySessionId: { 'session-b': ['session-c'], 'session-c': ['session-b'] }
        };
        setAcceptedOverlayById(held.overlayId, held);
        groupStateSnapshotsRepository.setGroupStateSnapshot({
            ...group,
            group: { ...group.group, acceptedLayoutIdentity: toGroupLayoutIdentity(topology) }
        });

        const publication = await adoptPublication(topology, webRtcGroupManager());

        expect(publication).toMatchObject({ role: 'accepted', outcome: 'adopted', changed: true });
        expect(findAcceptedOverlayById(topology.overlayId)?.nextHopSessionIds).toEqual([]);
        expect(readableLayoutTransitionsCache().read(topology.overlayId)).toEqual([{
            replaced: held,
            replacedBy: toGroupLayoutIdentity(topology),
            replacedAtEpochMs: ADOPTION_EPOCH_MS
        }]);
    });

    it('notifies RTC ownership before publishing an accepted overlay change to browser observers', async () => {
        const group = groupSnapshot(2);
        const topology = topologySnapshot(group, group.causalRevision, 3);
        const acceptedGroup = groupSnapshot(2, toGroupLayoutIdentity(topology));
        const order: string[] = [];
        const manager = webRtcGroupManager(async () => {
            order.push('rtc-reconciled');
        });
        groupStateSnapshotsRepository.setGroupStateSnapshot(acceptedGroup);
        await acceptGroupSnapshotUpdate(
            acceptedGroup,
            manager,
            { localSessionId: 'session-a', bootstrapDegree: 5 }
        );
        const unsubscribe = onAcceptedOverlayChange(() => {
            order.push('browser-observer');
        });

        await adoptOverlayTopology({
            topology,
            sessionId: 'session-a',
            deferredTopologies,
            webRtcGroupManager: manager,
            adoption: 'publication'
        });
        unsubscribe();

        expect(order).toEqual(['rtc-reconciled', 'browser-observer']);
    });

    it('does not promote a browser-local bootstrap that only shares the accepted identity tuple', async () => {
        const initialGroup = groupSnapshot(1);
        const manager = webRtcGroupManager();
        await acceptGroupSnapshotUpdate(
            initialGroup,
            manager,
            { localSessionId: 'session-a', bootstrapDegree: 5 }
        );

        const overlayId = toScopedOverlayId(initialGroup.group);
        await acceptGroupSnapshotUpdate(
            groupSnapshot(1, {
                groupRevision: 1,
                presenceRevision: 1,
                version: 1,
                state: 'active'
            }),
            manager,
            { localSessionId: 'session-a', bootstrapDegree: 5 }
        );

        expect(findPlannedOverlayById(overlayId)?.provenance).toBe('bootstrap');
        expect(findAcceptedOverlayById(overlayId)).toBeUndefined();
    });

    it('drops superseded and incomparable publications without breaking the handler', async () => {
        const accepted = topologySnapshot(
            groupSnapshot(4),
            { groupRevision: 4, presenceRevision: 4 },
            4
        );
        const acceptedGroup = groupSnapshot(4, toGroupLayoutIdentity(accepted));
        const manager = webRtcGroupManager();
        groupStateSnapshotsRepository.setGroupStateSnapshot(acceptedGroup);

        const superseded = topologySnapshot(
            acceptedGroup,
            { groupRevision: 3, presenceRevision: 3 },
            3
        );
        const incomparable = topologySnapshot(
            acceptedGroup,
            { groupRevision: 5, presenceRevision: 3 },
            5
        );

        await expect(adoptOverlayTopology({
            topology: superseded,
            sessionId: 'session-a',
            deferredTopologies,
            webRtcGroupManager: manager,
            adoption: 'publication'
        })).resolves.toMatchObject({ role: 'superseded', changed: false });
        await expect(adoptOverlayTopology({
            topology: incomparable,
            sessionId: 'session-a',
            deferredTopologies,
            webRtcGroupManager: manager,
            adoption: 'publication'
        })).resolves.toMatchObject({ role: 'incomparable', changed: false });
        expect(findPlannedOverlayById(accepted.overlayId)).toBeUndefined();
    });

    it('creates bootstrap only in planned and clears both roles on membership loss', async () => {
        const joined = groupSnapshot(1);
        const manager = webRtcGroupManager();

        await acceptGroupSnapshotUpdate(
            joined,
            manager,
            { localSessionId: 'session-a', bootstrapDegree: 5 }
        );

        const overlayId = toScopedOverlayId(joined.group);
        expect(findPlannedOverlayById(overlayId)?.provenance).toBe('bootstrap');
        expect(findAcceptedOverlayById(overlayId)).toBeUndefined();
        setAcceptedOverlayById(overlayId, topologyOverlay(joined, ['session-b'], 2));
        setPlannedOverlayById(overlayId, topologyOverlay(joined, ['session-c'], 3));

        await acceptGroupSnapshotUpdate(
            groupSnapshot(2, undefined, ['session-b', 'session-c']),
            manager,
            { localSessionId: 'session-a', bootstrapDegree: 5 }
        );

        expect(findPlannedOverlayById(overlayId)).toBeUndefined();
        expect(findAcceptedOverlayById(overlayId)).toBeUndefined();
    });

    it('replaces stale accepted A with server-planned B when the group accepts B', async () => {
        const groupA = groupSnapshot(1);
        const acceptedA = topologySnapshot(
            groupA,
            { groupRevision: 1, presenceRevision: 1 },
            1
        );
        const groupB = groupSnapshot(2);
        const plannedB = topologySnapshot(
            groupB,
            { groupRevision: 2, presenceRevision: 2 },
            2
        );
        const acceptedGroupB = groupSnapshot(2, toGroupLayoutIdentity(plannedB));
        const overlayId = plannedB.overlayId;
        setAcceptedOverlayById(
            overlayId,
            toOverlayInfoForSession(acceptedA, 'session-a')
        );
        setPlannedOverlayById(
            overlayId,
            toOverlayInfoForSession(plannedB, 'session-a')
        );
        groupStateSnapshotsRepository.setGroupStateSnapshot(acceptedGroupB);

        await acceptGroupSnapshotUpdate(
            acceptedGroupB,
            webRtcGroupManager(),
            { localSessionId: 'session-a', bootstrapDegree: 5 }
        );

        expect(findAcceptedOverlayById(overlayId)).toEqual(
            toOverlayInfoForSession(plannedB, 'session-a')
        );
        expect(findPlannedOverlayById(overlayId)).toBeUndefined();
    });

    it('drops a delayed publication after group removal and admits publication after rejoin', async () => {
        const joined = groupSnapshot(1);
        const delayedTopology = topologySnapshot(
            joined,
            { groupRevision: 2, presenceRevision: 2 },
            2
        );
        const manager = webRtcGroupManager();
        groupStateSnapshotsRepository.setGroupStateSnapshot(joined);
        await acceptGroupSnapshotUpdate(
            joined,
            manager,
            { localSessionId: 'session-a', bootstrapDegree: 5 }
        );
        groupStateSnapshotsRepository.removeGroupStateSnapshotByRef(joined.group);
        await acceptGroupSnapshotRemoval(joined, manager);

        await expect(adoptOverlayTopology({
            topology: delayedTopology,
            sessionId: 'session-a',
            deferredTopologies,
            webRtcGroupManager: manager,
            adoption: 'publication'
        })).resolves.toMatchObject({
            outcome: 'membership-ineligible-dropped',
            changed: false
        });

        expect(findPlannedOverlayById(delayedTopology.overlayId)).toBeUndefined();
        expect(findAcceptedOverlayById(delayedTopology.overlayId)).toBeUndefined();

        const rejoined = groupSnapshot(3);
        const currentTopology = topologySnapshot(
            rejoined,
            { groupRevision: 4, presenceRevision: 4 },
            4
        );
        groupStateSnapshotsRepository.setGroupStateSnapshot(rejoined);
        await acceptGroupSnapshotUpdate(
            rejoined,
            manager,
            { localSessionId: 'session-a', bootstrapDegree: 5 }
        );

        await expect(adoptOverlayTopology({
            topology: currentTopology,
            sessionId: 'session-a',
            deferredTopologies,
            webRtcGroupManager: manager,
            adoption: 'publication'
        })).resolves.toMatchObject({
            role: 'planned',
            changed: true
        });
        expect(findPlannedOverlayById(currentTopology.overlayId)?.overlayVersion).toBe(4);
    });

    it('drops a planned layout the group snapshot accepted past, before and after the accepted layout arrives', async () => {
        const manager = webRtcGroupManager();
        const passed = topologySnapshot(groupAt({ groupRevision: 20, presenceRevision: 7 }), { groupRevision: 20, presenceRevision: 7 }, 5);
        const accepted = topologySnapshot(groupAt({ groupRevision: 21, presenceRevision: 8 }), { groupRevision: 21, presenceRevision: 8 }, 6);
        groupStateSnapshotsRepository.setGroupStateSnapshot(groupAt({ groupRevision: 20, presenceRevision: 7 }));
        await expect(adoptPublication(passed, manager)).resolves.toMatchObject({ role: 'planned', changed: true });

        await acceptObservedSnapshot(groupAt({ groupRevision: 21, presenceRevision: 8 }, toGroupLayoutIdentity(accepted)), manager);
        expect(findPlannedOverlayById(passed.overlayId)).toMatchObject({ provenance: 'bootstrap' });

        await expect(adoptPublication(accepted, manager)).resolves.toMatchObject({ role: 'accepted', changed: true });
        expect(findAcceptedOverlayById(accepted.overlayId)).toEqual(toOverlayInfoForSession(accepted, 'session-a'));
        expect(findPlannedOverlayById(passed.overlayId)).toMatchObject({ provenance: 'bootstrap' });
    });

    it('an accepted publication drops a planned layout it has passed and reports the removal as a change', async () => {
        let notifications = 0;
        const manager = webRtcGroupManager(async () => {
            notifications += 1;
        });
        const passed = topologySnapshot(groupAt({ groupRevision: 20, presenceRevision: 7 }), { groupRevision: 20, presenceRevision: 7 }, 5);
        const accepted = topologySnapshot(groupAt({ groupRevision: 21, presenceRevision: 8 }), { groupRevision: 21, presenceRevision: 8 }, 6);
        groupStateSnapshotsRepository.setGroupStateSnapshot(groupAt({ groupRevision: 20, presenceRevision: 7 }));
        await adoptPublication(passed, manager);
        groupStateSnapshotsRepository.setGroupStateSnapshot(
            groupAt({ groupRevision: 21, presenceRevision: 8 }, toGroupLayoutIdentity(accepted))
        );
        notifications = 0;

        await expect(adoptPublication(accepted, manager)).resolves.toMatchObject({ role: 'accepted', changed: true });
        expect(findPlannedOverlayById(passed.overlayId)).toBeUndefined();
        expect(findAcceptedOverlayById(accepted.overlayId)).toEqual(toOverlayInfoForSession(accepted, 'session-a'));
        expect(notifications).toBe(1);

        setPlannedOverlayById(passed.overlayId, toOverlayInfoForSession(passed, 'session-a'));
        await waitForPlannedOverlayChangesIdle();
        await expect(adoptPublication(accepted, manager)).resolves.toMatchObject({
            role: 'accepted',
            outcome: 'equal',
            changed: true
        });
        expect(findPlannedOverlayById(passed.overlayId)).toBeUndefined();
        expect(notifications).toBe(2);
    });

    it.each([
        { order: 'newer than', plannedRevision: { groupRevision: 22, presenceRevision: 9 } },
        { order: 'incomparable to', plannedRevision: { groupRevision: 22, presenceRevision: 7 } }
    ])('keeps a planned layout $order the accepted one through the snapshot and the accepted publication', async ({ plannedRevision }) => {
        const manager = webRtcGroupManager();
        const planned = topologySnapshot(groupAt(plannedRevision), plannedRevision, 7);
        const accepted = topologySnapshot(groupAt({ groupRevision: 21, presenceRevision: 8 }), { groupRevision: 21, presenceRevision: 8 }, 6);
        const plannedOverlay = toOverlayInfoForSession(planned, 'session-a');
        groupStateSnapshotsRepository.setGroupStateSnapshot(groupAt({ groupRevision: 20, presenceRevision: 7 }));
        await expect(adoptPublication(planned, manager)).resolves.toMatchObject({ role: 'planned', changed: true });

        await acceptObservedSnapshot(groupAt({ groupRevision: 21, presenceRevision: 8 }, toGroupLayoutIdentity(accepted)), manager);
        expect(findPlannedOverlayById(planned.overlayId)).toEqual(plannedOverlay);

        await expect(adoptPublication(accepted, manager)).resolves.toMatchObject({ role: 'accepted', changed: true });
        expect(findPlannedOverlayById(planned.overlayId)).toEqual(plannedOverlay);
    });

    it('an accepted tombstone drops the active planned layout at the same tuple', async () => {
        const manager = webRtcGroupManager();
        const active = topologySnapshot(groupSnapshot(2), { groupRevision: 2, presenceRevision: 2 }, 2);
        const tombstone: RallarOverlayTopologySnapshot = { ...active, state: 'removed', nextHopsBySessionId: { 'session-a': [], 'session-b': [] } };
        groupStateSnapshotsRepository.setGroupStateSnapshot(groupSnapshot(2));
        await expect(adoptPublication(active, manager)).resolves.toMatchObject({ role: 'planned', changed: true });
        groupStateSnapshotsRepository.setGroupStateSnapshot(groupSnapshot(3, toGroupLayoutIdentity(tombstone)));

        await expect(adoptPublication(tombstone, manager)).resolves.toMatchObject({ role: 'accepted', changed: true });

        expect(findPlannedOverlayById(active.overlayId)).toBeUndefined();
    });

    it('drops a delayed publication after membership loss without recreating either role', async () => {
        const joined = groupSnapshot(1);
        const lostMembership = groupSnapshot(2, undefined, ['session-b', 'session-c']);
        // Planned before the loss: the cache has passed its revision without the own session.
        const delayedTopology = topologySnapshot(
            joined,
            { groupRevision: 1, presenceRevision: 1 },
            3
        );
        const manager = webRtcGroupManager();
        const adoptionOutcomes: string[] = [];
        setOverlayAdoptionDiagnosticsSink((event) => {
            adoptionOutcomes.push(event.outcome);
        });
        groupStateSnapshotsRepository.setGroupStateSnapshot(joined);
        await acceptGroupSnapshotUpdate(
            joined,
            manager,
            { localSessionId: 'session-a', bootstrapDegree: 5 }
        );
        groupStateSnapshotsRepository.setGroupStateSnapshot(lostMembership);
        await acceptGroupSnapshotUpdate(
            lostMembership,
            manager,
            { localSessionId: 'session-a', bootstrapDegree: 5 }
        );

        await expect(adoptOverlayTopology({
            topology: delayedTopology,
            sessionId: 'session-a',
            deferredTopologies,
            webRtcGroupManager: manager,
            adoption: 'publication'
        })).resolves.toMatchObject({
            outcome: 'membership-ineligible-dropped',
            changed: false
        });

        expect(findPlannedOverlayById(delayedTopology.overlayId)).toBeUndefined();
        expect(findAcceptedOverlayById(delayedTopology.overlayId)).toBeUndefined();
        expect(adoptionOutcomes).toContain('membership-ineligible-dropped');
    });
});

function webRtcGroupManager(
    notifyOverlayTopologyChanged: () => Promise<void> = async () => undefined
): GroupSnapshotRtcSyncPort & Pick<WebRtcGroupManager, 'notifyOverlayTopologyChanged'> {
    return {
        notifyOverlayTopologyChanged,
        acceptGroupUpdate: async () => undefined,
        ensureAllGroupsConnected: async () => undefined,
        delete: async () => false,
        has: () => true
    };
}

function groupAt(
    causalRevision: GroupStateCausalRevision,
    acceptedLayoutIdentity?: ReturnType<typeof toGroupLayoutIdentity>,
    sessionIds?: readonly string[]
): GroupSnapshot {
    const snapshot = groupSnapshot(causalRevision.groupRevision, acceptedLayoutIdentity, sessionIds);
    return {
        ...snapshot,
        causalRevision,
        group: {
            ...snapshot.group,
            snapshotVersion: causalRevision.groupRevision,
            presenceVersion: causalRevision.presenceRevision
        }
    };
}

function groupSnapshot(
    version: number,
    acceptedLayoutIdentity?: ReturnType<typeof toGroupLayoutIdentity>,
    sessionIds: readonly string[] = ['session-a', 'session-b', 'session-c']
): GroupSnapshot {
    return {
        causalRevision: { groupRevision: version, presenceRevision: version },
        group: createTestGroup({
            groupId: 'group-1',
            snapshotVersion: version,
            rosterVersion: version,
            presenceVersion: version,
            acceptedLayoutIdentity: acceptedLayoutIdentity ?? null
        }),
        members: [],
        activeSessions: sessionIds.map(activeSession),
        memberCount: sessionIds.length,
        onlineMemberCount: sessionIds.length,
        publicationGrants: []
    };
}

function toDrainingSnapshot(snapshot: GroupSnapshot, drainingSessionId: string): GroupSnapshot {
    return {
        ...snapshot,
        activeSessions: snapshot.activeSessions.map((session) => session.sessionId === drainingSessionId ? { ...session, drainingAtEpochMs: 1_500 } : session)
    };
}

function activeSession(sessionId: string): GroupSnapshot['activeSessions'][number] {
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

function topologySnapshot(
    group: GroupSnapshot,
    causalRevision: GroupStateCausalRevision,
    version: number
): RallarOverlayTopologySnapshot {
    return {
        sourceGroupStateCausalRevision: causalRevision,
        state: 'active',
        overlayId: toScopedOverlayId(group.group),
        groupRef: group.group,
        name: group.group.displayName,
        topology: 'tree',
        activeSessionIds: group.activeSessions.map((session) => session.sessionId),
        nextHopsBySessionId: {
            'session-a': ['session-b'],
            'session-b': ['session-a']
        },
        degreeLimit: 5,
        version,
        createdByClientId: 'server',
        createdAtEpochMs: 1,
        updatedAtEpochMs: version
    };
}

function topologyOverlay(
    group: GroupSnapshot,
    nextHopSessionIds: readonly string[],
    version: number
): OverlayInfo {
    return {
        sourceGroupStateCausalRevision: {
            groupRevision: version,
            presenceRevision: version
        },
        provenance: 'server' as const,
        state: 'active' as const,
        overlayId: toScopedOverlayId(group.group),
        groupRef: group.group,
        topology: 'tree' as const,
        name: group.group.displayName,
        createdByClientId: 'server',
        createdAtEpochMs: 1,
        nextHopSessionIds: [...nextHopSessionIds],
        nextHopsBySessionId: undefined,
        degreeLimit: 5,
        overlayVersion: version,
        updatedAtEpochMs: version
    };
}
