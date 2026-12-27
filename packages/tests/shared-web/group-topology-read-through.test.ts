// dprint-ignore
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { hydrateGroupTopologyOverlays, type GroupTopologyReadThrough } from '@shared-web/browser/state-read/hydrate-group-topology-overlays.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupTopologyManagementView } from '@shared/api/graph-topology-management-types.ts';
import { toGroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { AuditStamp, GroupSnapshot, GroupStateCausalRevision } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import { toOverlayInfoForSession } from '@shared/api/overlay-topology.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { DEFAULT_STATE_APPLICATION_ID, DEFAULT_STATE_WORKSPACE_ID } from '@shared/api/state-types.ts';
import { defaultRepositoryManager } from '@shared/cache/defaultRepositoryManager.ts';
import { resolveRtcReplacedLayoutContext } from '@shared/multicast/room-authority/resolve-rtc-replaced-layout-context.ts';
import * as groupStateSnapshotsRepository from '@shared/repository/group-state-snapshots-repository.ts';
import {
    findAcceptedOverlayById,
    findPlannedOverlayById,
    readableAcceptedOverlayCache,
    readableLayoutTransitionsCache,
    readablePlannedOverlayCache,
    removeAcceptedOverlayById,
    removePlannedOverlayById,
    setAcceptedOverlayById,
    setPlannedOverlayById
} from '@shared/repository/overlays-repository.ts';
import { reconcileGroupSnapshotAcceptedLayout } from '@shared/services/group-snapshot-rtc-sync.ts';
import type { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';

import { configureTestCacheRepositories } from '../configure-test-cache-repositories.ts';
import { createTestGroup } from '../create-test-group.ts';

const scope: StateScope = {
    applicationId: DEFAULT_STATE_APPLICATION_ID,
    workspaceId: DEFAULT_STATE_WORKSPACE_ID
};

describe('group topology read-through', () => {
    beforeEach(() => {
        configureTestCacheRepositories();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('adopts the current server overlay for each joined group', async () => {
        const group = createGroupSnapshot('room-a', ['session-a', 'session-b']);
        groupStateSnapshotsRepository.setGroupStateSnapshot(group);
        const topology = createTopologySnapshot(group, { groupRevision: 2, presenceRevision: 2 }, 3);
        const requestedUrls: string[] = [];
        vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
            requestedUrls.push(String(input));
            return jsonResponse(topologyView(group, topology));
        });
        let topologyChangeNotified = false;
        const manager = createWebRtcGroupManager(() => {
            topologyChangeNotified = true;
        });

        const outcomes = await hydrateGroupTopologyOverlays({
            groupSnapshots: [group],
            sessionId: 'session-a',
            webRtcGroupManager: manager,
            scope,
            apiRequest: { authSession: null }
        });

        expect(outcomes).toEqual([{ groupId: 'room-a', outcome: 'adopted' }]);
        expect(requestedUrls).toEqual([expect.stringContaining('/groups/room-a/topology')]);
        const overlay = findPlannedOverlayById(topology.overlayId);
        expect(overlay?.provenance).toBe('server');
        expect(overlay?.overlayVersion).toBe(3);
        expect(topologyChangeNotified).toBe(true);
    });

    it('skips groups the session has not joined and reports absent overlays', async () => {
        const joined = createGroupSnapshot('room-a', ['session-a']);
        const notJoined = createGroupSnapshot('room-b', ['session-b']);
        groupStateSnapshotsRepository.setGroupStateSnapshots([joined, notJoined]);
        const requestedUrls: string[] = [];
        vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
            requestedUrls.push(String(input));
            return jsonResponse(topologyView(joined, null));
        });

        const outcomes = await hydrateGroupTopologyOverlays({
            groupSnapshots: [joined, notJoined],
            sessionId: 'session-a',
            webRtcGroupManager: createWebRtcGroupManager(),
            scope,
            apiRequest: { authSession: null }
        });

        expect(outcomes).toEqual([{ groupId: 'room-a', outcome: 'no-overlay' }]);
        expect(requestedUrls).toEqual([expect.stringContaining('/groups/room-a/topology')]);
    });

    it('reports a failed read without breaking the remaining groups', async () => {
        const groupA = createGroupSnapshot('room-a', ['session-a']);
        const groupB = createGroupSnapshot('room-b', ['session-a']);
        groupStateSnapshotsRepository.setGroupStateSnapshots([groupA, groupB]);
        const topologyB = createTopologySnapshot(groupB, { groupRevision: 1, presenceRevision: 1 }, 1);
        const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
            if (String(input).includes('/groups/room-a/')) {
                throw new Error('network down');
            }
            return jsonResponse(topologyView(groupB, topologyB));
        });
        vi.stubGlobal('fetch', fetchMock);

        const outcomes = await hydrateGroupTopologyOverlays({
            groupSnapshots: [groupA, groupB],
            sessionId: 'session-a',
            webRtcGroupManager: createWebRtcGroupManager(),
            scope,
            apiRequest: { authSession: null }
        });

        expect(outcomes).toEqual([
            { groupId: 'room-a', outcome: 'read-failed' },
            { groupId: 'room-b', outcome: 'adopted' }
        ]);
    });

    it('force-adopts an incomparable server overlay as fresh durable current state', async () => {
        const group = createGroupSnapshot('room-a', ['session-a']);
        groupStateSnapshotsRepository.setGroupStateSnapshot(group);
        const existing = createTopologySnapshot(group, { groupRevision: 2, presenceRevision: 1 }, 5);
        setPlannedOverlayById(existing.overlayId, toOverlayInfoForSession(existing, 'session-a'));
        const incoming = createTopologySnapshot(group, { groupRevision: 1, presenceRevision: 2 }, 6);
        const fetchMock = vi.fn(async () => jsonResponse(topologyView(group, incoming)));
        vi.stubGlobal('fetch', fetchMock);

        const outcomes = await hydrateGroupTopologyOverlays({
            groupSnapshots: [group],
            sessionId: 'session-a',
            webRtcGroupManager: createWebRtcGroupManager(),
            scope,
            apiRequest: { authSession: null }
        });

        expect(outcomes).toEqual([{ groupId: 'room-a', outcome: 'adopted' }]);
        expect(findPlannedOverlayById(incoming.overlayId)?.overlayVersion).toBe(6);
    });

    it.each(['active', 'removed'] as const)('preserves a newer %s role observation while an incomparable read is pending', async (state) => {
        const group = createGroupSnapshot('room-a', ['session-a']);
        groupStateSnapshotsRepository.setGroupStateSnapshot(group);
        const response = Promise.withResolvers<Response>();
        const requestStarted = Promise.withResolvers<void>();
        vi.stubGlobal('fetch', () => {
            requestStarted.resolve();
            return response.promise;
        });
        const hydration = hydrateGroupTopologyOverlays({
            groupSnapshots: [group],
            sessionId: 'session-a',
            webRtcGroupManager: createWebRtcGroupManager(),
            scope,
            apiRequest: { authSession: null }
        });
        await requestStarted.promise;
        const publication: RallarOverlayTopologySnapshot = {
            ...createTopologySnapshot(group, { groupRevision: 2, presenceRevision: 1 }, 7),
            state,
            nextHopsBySessionId: { 'session-a': [] }
        };
        setPlannedOverlayById(publication.overlayId, toOverlayInfoForSession(publication, 'session-a'));
        setAcceptedOverlayById(publication.overlayId, toOverlayInfoForSession(publication, 'session-a'));
        const stale = createTopologySnapshot(group, { groupRevision: 1, presenceRevision: 2 }, 6);
        response.resolve(jsonResponse(topologyView(group, stale, stale)));

        await expect(hydration).resolves.toEqual([{ groupId: 'room-a', outcome: 'revision-conflict' }]);
        expect(readablePlannedOverlayCache().read(publication.overlayId)).toMatchObject({ overlayVersion: 7, state });
        expect(readableAcceptedOverlayCache().read(publication.overlayId)).toMatchObject({ overlayVersion: 7, state });
    });

    it('hydrates and clears the planned and accepted current-state fields independently', async () => {
        const group = createGroupSnapshot('room-a', ['session-a']);
        groupStateSnapshotsRepository.setGroupStateSnapshot(group);
        const planned = createTopologySnapshot(group, { groupRevision: 3, presenceRevision: 3 }, 4);
        const accepted = createTopologySnapshot(group, { groupRevision: 2, presenceRevision: 2 }, 3);
        const responses = [
            topologyView(group, planned, accepted),
            topologyView(group, null, null)
        ];
        vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(responses.shift())));
        const manager = createWebRtcGroupManager();

        await hydrateGroupTopologyOverlays({
            groupSnapshots: [group],
            sessionId: 'session-a',
            webRtcGroupManager: manager,
            scope,
            apiRequest: { authSession: null }
        });

        expect(findPlannedOverlayById(planned.overlayId)?.overlayVersion).toBe(4);
        expect(findAcceptedOverlayById(accepted.overlayId)?.overlayVersion).toBe(3);

        const cleared = await hydrateGroupTopologyOverlays({
            groupSnapshots: [group],
            sessionId: 'session-a',
            webRtcGroupManager: manager,
            scope,
            apiRequest: { authSession: null }
        });

        expect(cleared).toEqual([{ groupId: 'room-a', outcome: 'no-overlay' }]);
        expect(findPlannedOverlayById(planned.overlayId)).toBeUndefined();
        expect(findAcceptedOverlayById(accepted.overlayId)).toBeUndefined();
    });

    it('hydrates same-tuple tombstones into both roles without reviving a delayed active copy', async () => {
        const group = createGroupSnapshot('room-a', ['session-a']);
        groupStateSnapshotsRepository.setGroupStateSnapshot(group);
        const active = createTopologySnapshot(group, { groupRevision: 2, presenceRevision: 2 }, 3);
        const removed: RallarOverlayTopologySnapshot = {
            ...active,
            state: 'removed',
            nextHopsBySessionId: { 'session-a': [] }
        };
        const responses = [active, removed, null, active];
        vi.stubGlobal('fetch', async () => {
            const snapshot = responses.shift();
            if (snapshot === undefined) {
                throw new Error('No topology response prepared');
            }
            return jsonResponse(topologyView(group, snapshot, snapshot));
        });
        const input = {
            groupSnapshots: [group],
            sessionId: 'session-a',
            scope,
            webRtcGroupManager: createWebRtcGroupManager(),
            apiRequest: { authSession: null }
        };
        await hydrateGroupTopologyOverlays(input);
        expect(findPlannedOverlayById(active.overlayId)?.state).toBe('active');
        expect(findAcceptedOverlayById(active.overlayId)?.state).toBe('active');
        for (
            const delivery of [
                { name: 'retirement', outcome: 'adopted' },
                { name: 'absent snapshot', outcome: 'no-overlay' },
                { name: 'delayed active', outcome: 'adopted' }
            ]
        ) {
            expect(await hydrateGroupTopologyOverlays(input), delivery.name)
                .toEqual([{ groupId: 'room-a', outcome: delivery.outcome }]);
            expect(findPlannedOverlayById(active.overlayId)).toBeUndefined();
            expect(findAcceptedOverlayById(active.overlayId)).toBeUndefined();
            expect(readablePlannedOverlayCache().read(active.overlayId)?.state).toBe('removed');
            expect(readableAcceptedOverlayCache().read(active.overlayId)?.state).toBe('removed');
        }
    });

    it('preserves newer planned and accepted publications that arrive while a null read is pending', async () => {
        const group = createGroupSnapshot('room-a', ['session-a']);
        groupStateSnapshotsRepository.setGroupStateSnapshot(group);
        const overlayId = toScopedOverlayId(group.group);
        const oldPlanned = createTopologySnapshot(group, { groupRevision: 1, presenceRevision: 1 }, 1);
        const oldAccepted = createTopologySnapshot(group, { groupRevision: 1, presenceRevision: 1 }, 1);
        setPlannedOverlayById(overlayId, toOverlayInfoForSession(oldPlanned, 'session-a'));
        setAcceptedOverlayById(overlayId, toOverlayInfoForSession(oldAccepted, 'session-a'));
        const response = Promise.withResolvers<Response>();
        const requestStarted = Promise.withResolvers<void>();
        vi.stubGlobal('fetch', () => {
            requestStarted.resolve();
            return response.promise;
        });
        const manager = createWebRtcGroupManager();

        const hydration = hydrateGroupTopologyOverlays({
            groupSnapshots: [group],
            sessionId: 'session-a',
            webRtcGroupManager: manager,
            scope,
            apiRequest: { authSession: null }
        });
        await requestStarted.promise;

        const newerPlanned = createTopologySnapshot(group, { groupRevision: 2, presenceRevision: 2 }, 2);
        const newerAccepted = createTopologySnapshot(group, { groupRevision: 2, presenceRevision: 2 }, 2);
        setPlannedOverlayById(overlayId, toOverlayInfoForSession(newerPlanned, 'session-a'));
        setAcceptedOverlayById(overlayId, toOverlayInfoForSession(newerAccepted, 'session-a'));
        response.resolve(jsonResponse(topologyView(group, null, null)));

        await expect(hydration).resolves.toEqual([{ groupId: 'room-a', outcome: 'no-overlay' }]);
        expect(findPlannedOverlayById(overlayId)?.overlayVersion).toBe(2);
        expect(findAcceptedOverlayById(overlayId)?.overlayVersion).toBe(2);
    });

    it('clears unchanged planned and accepted observations when a null read completes', async () => {
        const group = createGroupSnapshot('room-a', ['session-a']);
        groupStateSnapshotsRepository.setGroupStateSnapshot(group);
        const overlayId = toScopedOverlayId(group.group);
        const planned = createTopologySnapshot(group, { groupRevision: 1, presenceRevision: 1 }, 1);
        const accepted = createTopologySnapshot(group, { groupRevision: 1, presenceRevision: 1 }, 1);
        setPlannedOverlayById(overlayId, toOverlayInfoForSession(planned, 'session-a'));
        setAcceptedOverlayById(overlayId, toOverlayInfoForSession(accepted, 'session-a'));
        const response = Promise.withResolvers<Response>();
        const requestStarted = Promise.withResolvers<void>();
        vi.stubGlobal('fetch', () => {
            requestStarted.resolve();
            return response.promise;
        });
        let topologyChangeNotified = false;
        const manager = createWebRtcGroupManager(() => {
            topologyChangeNotified = true;
        });

        const hydration = hydrateGroupTopologyOverlays({
            groupSnapshots: [group],
            sessionId: 'session-a',
            webRtcGroupManager: manager,
            scope,
            apiRequest: { authSession: null }
        });
        await requestStarted.promise;
        response.resolve(jsonResponse(topologyView(group, null, null)));

        await expect(hydration).resolves.toEqual([{ groupId: 'room-a', outcome: 'no-overlay' }]);
        expect(findPlannedOverlayById(overlayId)).toBeUndefined();
        expect(findAcceptedOverlayById(overlayId)).toBeUndefined();
        expect(topologyChangeNotified).toBe(true);
    });

    it('does not restore an obsolete accepted layout after group authority changes during the read', async () => {
        const group = createGroupSnapshot('room-a', ['session-a']);
        groupStateSnapshotsRepository.setGroupStateSnapshot(group);
        const accepted = createTopologySnapshot(group, { groupRevision: 1, presenceRevision: 1 }, 1);
        setAcceptedOverlayById(accepted.overlayId, toOverlayInfoForSession(accepted, 'session-a'));
        const response = Promise.withResolvers<Response>();
        const requestStarted = Promise.withResolvers<void>();
        vi.stubGlobal('fetch', () => {
            requestStarted.resolve();
            return response.promise;
        });

        const hydration = hydrateGroupTopologyOverlays({
            groupSnapshots: [group],
            sessionId: 'session-a',
            scope,
            webRtcGroupManager: createWebRtcGroupManager(),
            apiRequest: { authSession: null }
        });
        await requestStarted.promise;
        const newer: GroupSnapshot = {
            ...group,
            group: { ...group.group, snapshotVersion: group.group.snapshotVersion + 1 },
            causalRevision: { ...group.causalRevision, groupRevision: group.causalRevision.groupRevision + 1 }
        };
        groupStateSnapshotsRepository.setGroupStateSnapshot(newer);
        removeAcceptedOverlayById(accepted.overlayId);
        response.resolve(jsonResponse(topologyView(group, null, accepted)));

        await hydration;
        expect(findAcceptedOverlayById(accepted.overlayId)).toBeUndefined();
    });

    it('does not resurrect overlay roles after membership is removed while a topology read is pending', async () => {
        const group = createGroupSnapshot('room-a', ['session-a', 'session-b']);
        groupStateSnapshotsRepository.setGroupStateSnapshot(group);
        const overlayId = toScopedOverlayId(group.group);
        const initial = createTopologySnapshot(group, { groupRevision: 1, presenceRevision: 1 }, 1);
        setPlannedOverlayById(overlayId, toOverlayInfoForSession(initial, 'session-a'));
        setAcceptedOverlayById(overlayId, toOverlayInfoForSession(initial, 'session-a'));
        const planned = createTopologySnapshot(group, { groupRevision: 2, presenceRevision: 2 }, 2);
        const accepted = createTopologySnapshot(group, { groupRevision: 1, presenceRevision: 1 }, 1);
        const response = Promise.withResolvers<Response>();
        const requestStarted = Promise.withResolvers<void>();
        vi.stubGlobal('fetch', () => {
            requestStarted.resolve();
            return response.promise;
        });
        const manager = createWebRtcGroupManager();

        const hydration = hydrateGroupTopologyOverlays({
            groupSnapshots: [group],
            sessionId: 'session-a',
            webRtcGroupManager: manager,
            scope,
            apiRequest: { authSession: null }
        });
        await requestStarted.promise;

        groupStateSnapshotsRepository.removeGroupStateSnapshotByRef(group.group);
        removeOverlayRoles(overlayId);
        response.resolve(jsonResponse(topologyView(group, planned, accepted)));

        await expect(hydration).resolves.toEqual([{ groupId: 'room-a', outcome: 'no-overlay' }]);
        expect(findPlannedOverlayById(overlayId)).toBeUndefined();
        expect(findAcceptedOverlayById(overlayId)).toBeUndefined();
    });

    it.each(['none', 'the same', 'a newer'] as const)(
        'keeps the layout the room state names, and takes a newer accepted one once the room state names it, with %s layout planned',
        async (plannedLayout) => {
            const room = createGroupSnapshot('room-a', ['session-a', 'session-b']);
            const held = createTopologySnapshot(room, { groupRevision: 1, presenceRevision: 1 }, 1);
            const accepted = createTopologySnapshot(room, { groupRevision: 2, presenceRevision: 2 }, 1);
            const newer = createTopologySnapshot(room, { groupRevision: 3, presenceRevision: 3 }, 1);
            const planned = { none: null, 'the same': accepted, 'a newer': newer }[plannedLayout];
            holdAcceptedLayout(room, held);
            // The page received the layout as planned before it lost its connection.
            setPlannedOverlayById(accepted.overlayId, toOverlayInfoForSession(accepted, 'session-a'));

            expect(await readThroughAccepted(room, planned, accepted)).toEqual([{ groupId: 'room-a', outcome: 'adopted' }]);

            expect(findAcceptedOverlayById(held.overlayId)?.sourceGroupStateCausalRevision).toEqual(held.sourceGroupStateCausalRevision);

            nameAcceptedLayout(room, accepted);

            expect(findAcceptedOverlayById(held.overlayId)?.sourceGroupStateCausalRevision).toEqual(accepted.sourceGroupStateCausalRevision);
            expect(findPlannedOverlayById(held.overlayId)?.sourceGroupStateCausalRevision)
                .toEqual(plannedLayout === 'a newer' ? newer.sourceGroupStateCausalRevision : undefined);
        }
    );

    it('keeps the layout the room state names against an accepted one that is incomparable with it', async () => {
        const room = createGroupSnapshot('room-a', ['session-a', 'session-b']);
        const held = createTopologySnapshot(room, { groupRevision: 2, presenceRevision: 1 }, 1);
        const accepted = createTopologySnapshot(room, { groupRevision: 1, presenceRevision: 2 }, 1);
        holdAcceptedLayout(room, held);

        await readThroughAccepted(room, null, accepted);

        expect(findAcceptedOverlayById(held.overlayId)?.sourceGroupStateCausalRevision).toEqual(held.sourceGroupStateCausalRevision);

        nameAcceptedLayout(room, accepted);

        expect(findAcceptedOverlayById(held.overlayId)?.sourceGroupStateCausalRevision).toEqual(accepted.sourceGroupStateCausalRevision);
    });

    it.each(['planned', 'accepted'] as const)(
        'takes the %s one, whichever the room state names, of a layout planned during the read and an incomparable accepted one',
        async (named) => {
            const room = createGroupSnapshot('room-a', ['session-a', 'session-b']);
            const held = createTopologySnapshot(room, { groupRevision: 1, presenceRevision: 1 }, 1);
            const layouts = {
                planned: createTopologySnapshot(room, { groupRevision: 2, presenceRevision: 2 }, 1),
                accepted: createTopologySnapshot(room, { groupRevision: 1, presenceRevision: 3 }, 1)
            };
            holdAcceptedLayout(room, held);

            await readThroughAccepted(room, null, layouts.accepted, () => {
                setPlannedOverlayById(held.overlayId, toOverlayInfoForSession(layouts.planned, 'session-a'));
            });

            expect(findAcceptedOverlayById(held.overlayId)?.sourceGroupStateCausalRevision).toEqual(held.sourceGroupStateCausalRevision);
            nameAcceptedLayout(room, layouts[named]);
            expect(findAcceptedOverlayById(held.overlayId)?.sourceGroupStateCausalRevision).toEqual(layouts[named].sourceGroupStateCausalRevision);
        }
    );

    it('replaces a layout the room state no longer names by the accepted one', async () => {
        const room = createGroupSnapshot('room-a', ['session-a', 'session-b']);
        const held = createTopologySnapshot(room, { groupRevision: 1, presenceRevision: 1 }, 1);
        const accepted = createTopologySnapshot(room, { groupRevision: 2, presenceRevision: 2 }, 1);
        setAcceptedOverlayById(held.overlayId, toOverlayInfoForSession(held, 'session-a'));
        const current = withAcceptedLayout(room, accepted);
        groupStateSnapshotsRepository.setGroupStateSnapshot(current);

        await readThroughAccepted(current, null, accepted);

        expect(findAcceptedOverlayById(held.overlayId)?.sourceGroupStateCausalRevision).toEqual(accepted.sourceGroupStateCausalRevision);
    });

    it('keeps routing over the replaced layout while the room state names one that never arrived and the read states a later one', async () => {
        const room = createGroupSnapshot('room-a', ['session-a', 'session-b']);
        const replaced = createTopologySnapshot(room, { groupRevision: 1, presenceRevision: 1 }, 1);
        const named = createTopologySnapshot(room, { groupRevision: 2, presenceRevision: 2 }, 1);
        const accepted = createTopologySnapshot(room, { groupRevision: 3, presenceRevision: 3 }, 1);
        setAcceptedOverlayById(replaced.overlayId, toOverlayInfoForSession(replaced, 'session-a'));
        nameAcceptedLayout(room, named);
        const current = withAcceptedLayout(room, named);
        groupStateSnapshotsRepository.setGroupStateSnapshot(current);
        expect(readReplacedLayoutRevision(current, replaced.overlayId)).toEqual(replaced.sourceGroupStateCausalRevision);

        await readThroughAccepted(current, null, accepted);

        expect(readReplacedLayoutRevision(current, replaced.overlayId)).toEqual(replaced.sourceGroupStateCausalRevision);

        nameAcceptedLayout(room, accepted);

        expect(findAcceptedOverlayById(replaced.overlayId)?.sourceGroupStateCausalRevision).toEqual(accepted.sourceGroupStateCausalRevision);
    });

    it.each(['none', 'the held one'] as const)(
        'keeps an awaited accepted layout that is incomparable with the held plan when the read plans %s',
        async (plannedLayout) => {
            const room = createGroupSnapshot('room-a', ['session-a', 'session-b']);
            const held = createTopologySnapshot(room, { groupRevision: 1, presenceRevision: 1 }, 1);
            const plan = createTopologySnapshot(room, { groupRevision: 3, presenceRevision: 2 }, 1);
            const accepted = createTopologySnapshot(room, { groupRevision: 2, presenceRevision: 3 }, 1);
            holdAcceptedLayout(room, held);
            setPlannedOverlayById(plan.overlayId, toOverlayInfoForSession(plan, 'session-a'));

            expect(await readThroughAccepted(room, plannedLayout === 'none' ? null : plan, accepted))
                .toEqual([{ groupId: 'room-a', outcome: 'adopted' }]);
            nameAcceptedLayout(room, accepted);

            expect(findAcceptedOverlayById(held.overlayId)?.sourceGroupStateCausalRevision).toEqual(accepted.sourceGroupStateCausalRevision);
        }
    );

    it('drops a plan the read no longer states when it is ahead of the accepted layout that awaits the room state', async () => {
        const room = createGroupSnapshot('room-a', ['session-a', 'session-b']);
        const held = createTopologySnapshot(room, { groupRevision: 1, presenceRevision: 1 }, 1);
        const accepted = createTopologySnapshot(room, { groupRevision: 2, presenceRevision: 2 }, 1);
        const withdrawn = createTopologySnapshot(room, { groupRevision: 3, presenceRevision: 3 }, 1);
        holdAcceptedLayout(room, held);
        setPlannedOverlayById(withdrawn.overlayId, toOverlayInfoForSession(withdrawn, 'session-a'));

        await readThroughAccepted(room, null, accepted);

        expect(findPlannedOverlayById(held.overlayId)?.sourceGroupStateCausalRevision).toEqual(accepted.sourceGroupStateCausalRevision);
        nameAcceptedLayout(room, accepted);
        expect(findAcceptedOverlayById(held.overlayId)?.sourceGroupStateCausalRevision).toEqual(accepted.sourceGroupStateCausalRevision);
    });

    it('takes a layout planned before the read when the room state names it after the read stated a later one', async () => {
        const room = createGroupSnapshot('room-a', ['session-a', 'session-b']);
        const held = createTopologySnapshot(room, { groupRevision: 1, presenceRevision: 1 }, 1);
        const between = createTopologySnapshot(room, { groupRevision: 2, presenceRevision: 2 }, 1);
        const accepted = createTopologySnapshot(room, { groupRevision: 3, presenceRevision: 3 }, 1);
        holdAcceptedLayout(room, held);
        setPlannedOverlayById(between.overlayId, toOverlayInfoForSession(between, 'session-a'));

        await readThroughAccepted(room, null, accepted);
        nameAcceptedLayout(room, between);

        expect(findAcceptedOverlayById(held.overlayId)?.sourceGroupStateCausalRevision).toEqual(between.sourceGroupStateCausalRevision);
    });

    it('keeps the layout the room state names when the read states that a later one was removed', async () => {
        const room = createGroupSnapshot('room-a', ['session-a', 'session-b']);
        const held = createTopologySnapshot(room, { groupRevision: 1, presenceRevision: 1 }, 1);
        const removed: RallarOverlayTopologySnapshot = {
            ...createTopologySnapshot(room, { groupRevision: 2, presenceRevision: 2 }, 1),
            state: 'removed',
            nextHopsBySessionId: { 'session-a': [], 'session-b': [] }
        };
        holdAcceptedLayout(room, held);

        expect(await readThroughAccepted(room, null, removed)).toEqual([{ groupId: 'room-a', outcome: 'adopted' }]);

        expect(findAcceptedOverlayById(held.overlayId)?.sourceGroupStateCausalRevision).toEqual(held.sourceGroupStateCausalRevision);
    });

    it('takes a layout read on a first join once the room state, which named an older one, names it', async () => {
        const room = createGroupSnapshot('room-a', ['session-a', 'session-b']);
        const older = createTopologySnapshot(room, { groupRevision: 1, presenceRevision: 1 }, 1);
        const accepted = createTopologySnapshot(room, { groupRevision: 2, presenceRevision: 2 }, 1);
        groupStateSnapshotsRepository.setGroupStateSnapshot(withAcceptedLayout(room, older));

        await readThroughAccepted(room, null, accepted);
        expect(findPlannedOverlayById(accepted.overlayId)?.sourceGroupStateCausalRevision).toEqual(accepted.sourceGroupStateCausalRevision);
        nameAcceptedLayout(room, accepted);

        expect(findAcceptedOverlayById(accepted.overlayId)?.sourceGroupStateCausalRevision).toEqual(accepted.sourceGroupStateCausalRevision);
    });

    it('rejects topology views whose outer group or overlay id differs from the requested group', async () => {
        const groupA = createGroupSnapshot('room-a', ['session-a']);
        const groupB = createGroupSnapshot('room-b', ['session-a']);
        groupStateSnapshotsRepository.setGroupStateSnapshots([groupA, groupB]);
        const wrongGroupRef = {
            ...groupB.group,
            groupId: 'other-room'
        };
        const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
            if (String(input).includes('/groups/room-a/')) {
                return jsonResponse({
                    ...topologyView(groupA, null, null),
                    overlayId: 'not-the-canonical-overlay-id'
                });
            }
            return jsonResponse({
                ...topologyView(groupB, null, null),
                groupRef: wrongGroupRef,
                overlayId: toScopedOverlayId(wrongGroupRef)
            });
        });
        vi.stubGlobal('fetch', fetchMock);

        const outcomes = await hydrateGroupTopologyOverlays({
            groupSnapshots: [groupA, groupB],
            sessionId: 'session-a',
            webRtcGroupManager: createWebRtcGroupManager(),
            scope,
            apiRequest: { authSession: null }
        });

        expect(outcomes).toEqual([
            { groupId: 'room-a', outcome: 'read-failed' },
            { groupId: 'room-b', outcome: 'read-failed' }
        ]);
    });

    it.each(['snapshot', 'acceptedSnapshot'] as const)(
        'rejects a %s whose canonical group and key differ from the outer topology view',
        async (role) => {
            const requestedGroup = createGroupSnapshot('room-a', ['session-a']);
            const otherGroup = createGroupSnapshot('room-b', ['session-a']);
            groupStateSnapshotsRepository.setGroupStateSnapshot(requestedGroup);
            const wrongSnapshot = createTopologySnapshot(
                otherGroup,
                { groupRevision: 1, presenceRevision: 1 },
                1
            );
            const view = {
                ...topologyView(requestedGroup, null, null),
                [role]: wrongSnapshot
            };
            vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(view)));

            const outcomes = await hydrateGroupTopologyOverlays({
                groupSnapshots: [requestedGroup],
                sessionId: 'session-a',
                webRtcGroupManager: createWebRtcGroupManager(),
                scope,
                apiRequest: { authSession: null }
            });

            expect(outcomes).toEqual([{ groupId: 'room-a', outcome: 'read-failed' }]);
            expect(findPlannedOverlayById(toScopedOverlayId(requestedGroup.group))).toBeUndefined();
            expect(findAcceptedOverlayById(toScopedOverlayId(requestedGroup.group))).toBeUndefined();
        }
    );
});

function withAcceptedLayout(room: GroupSnapshot, layout: RallarOverlayTopologySnapshot): GroupSnapshot {
    return { ...room, group: { ...room.group, acceptedLayoutIdentity: toGroupLayoutIdentity(layout) } };
}

/** The session holds `layout` accepted, in a room whose state names it. */
function holdAcceptedLayout(room: GroupSnapshot, layout: RallarOverlayTopologySnapshot): void {
    groupStateSnapshotsRepository.setGroupStateSnapshot(withAcceptedLayout(room, layout));
    setAcceptedOverlayById(layout.overlayId, toOverlayInfoForSession(layout, 'session-a'));
}

/** The room state that names `layout` accepted reaches the session. */
function nameAcceptedLayout(room: GroupSnapshot, layout: RallarOverlayTopologySnapshot): void {
    reconcileGroupSnapshotAcceptedLayout({
        snapshot: withAcceptedLayout(room, layout),
        localSessionId: 'session-a',
        overlayId: layout.overlayId,
        repositories: defaultRepositoryManager
    });
}

/** The layout that the session's own sends still go over while its accepted slot is empty. */
function readReplacedLayoutRevision(room: GroupSnapshot, overlayId: string): GroupStateCausalRevision | undefined {
    const transitions = readableLayoutTransitionsCache().read(overlayId) ?? [];
    return resolveRtcReplacedLayoutContext({
        overlayId,
        room,
        overlay: readableAcceptedOverlayCache().read(overlayId),
        layoutChanges: { transitions, replacedLayoutOverlapMs: 15_000, planned: null },
        connectedPeerIds: [],
        nowMs: transitions[0]?.replacedAtEpochMs ?? 0
    })?.overlay.sourceGroupStateCausalRevision;
}

async function readThroughAccepted(
    room: GroupSnapshot,
    planned: RallarOverlayTopologySnapshot | null,
    accepted: RallarOverlayTopologySnapshot,
    onRead: () => void = () => {}
): Promise<readonly GroupTopologyReadThrough[]> {
    vi.stubGlobal('fetch', async () => {
        onRead();
        return jsonResponse(topologyView(room, planned, accepted));
    });
    return await hydrateGroupTopologyOverlays({
        groupSnapshots: [room],
        sessionId: 'session-a',
        webRtcGroupManager: createWebRtcGroupManager(),
        scope,
        apiRequest: { authSession: null }
    });
}

function removeOverlayRoles(overlayId: string): void {
    removePlannedOverlayById(overlayId);
    removeAcceptedOverlayById(overlayId);
}

function jsonResponse(body: object | undefined): Response {
    return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' }
    });
}

function topologyView(
    group: GroupSnapshot,
    snapshot: RallarOverlayTopologySnapshot | null,
    acceptedSnapshot: RallarOverlayTopologySnapshot | null = null
): GroupTopologyManagementView {
    return {
        groupRef: {
            applicationId: group.group.applicationId,
            workspaceId: group.group.workspaceId,
            groupId: group.group.groupId
        },
        overlayId: toScopedOverlayId(group.group),
        snapshot,
        acceptedSnapshot,
        config: {
            serverDefaults: { topologyKind: 'auto', degreeLimit: 5, treeMinSize: 3, meshMinSize: 8, meshParamK: 2 },
            durable: null,
            temporary: null,
            requestOptions: null,
            effective: { topologyKind: 'auto', degreeLimit: 5, treeMinSize: 3, meshMinSize: 8, meshParamK: 2 }
        },
        kindFallback: null,
        pending: null
    };
}

function createWebRtcGroupManager(onTopologyChanged?: () => void): Pick<WebRtcGroupManager, 'notifyOverlayTopologyChanged'> {
    return {
        notifyOverlayTopologyChanged: async () => {
            onTopologyChanged?.();
        }
    };
}

function createGroupSnapshot(groupId: string, sessionIds: readonly string[]): GroupSnapshot {
    const ownerPrincipalId = sessionIds[0] ?? 'owner';
    return {
        causalRevision: { groupRevision: 1, presenceRevision: 1 },
        group: createTestGroup({
            applicationId: DEFAULT_STATE_APPLICATION_ID,
            workspaceId: DEFAULT_STATE_WORKSPACE_ID,
            groupId,
            displayName: groupId,
            snapshotVersion: 1,
            metadataVersion: 1,
            rosterVersion: 1,
            presenceVersion: 1,
            created: auditStamp(1),
            updated: auditStamp(1),
            activeMemberCount: sessionIds.length,
            ownerPrincipalId
        }),
        members: sessionIds.map((sessionId) => ({
            applicationId: DEFAULT_STATE_APPLICATION_ID,
            workspaceId: DEFAULT_STATE_WORKSPACE_ID,
            groupId,
            principalId: sessionId,
            role: 'member',
            status: 'active',
            joined: auditStamp(1),
            updated: auditStamp(1),
            left: null,
            removed: null,
            banned: null,
            invitedByPrincipalId: null,
            invitationExpiresAtEpochMs: null
        })),
        activeSessions: sessionIds.map((sessionId) => ({
            applicationId: DEFAULT_STATE_APPLICATION_ID,
            workspaceId: DEFAULT_STATE_WORKSPACE_ID,
            groupId,
            sessionId,
            principalId: sessionId,
            generationId: 'generation-1',
            connectionGenerationId: 'ws-generation-1',
            publicationKey: null,
            drainingAtEpochMs: null,
            generationVersion: 1,
            status: 'active',
            disconnectedAtEpochMs: null,
            disconnectReason: null,
            connectedAtEpochMs: 1,
            lastHeartbeatAtEpochMs: 1,
            expiresAtEpochMs: Date.now() + 120_000
        })),
        memberCount: sessionIds.length,
        onlineMemberCount: sessionIds.length,
        publicationGrants: []
    };
}

function createTopologySnapshot(
    group: GroupSnapshot,
    causalRevision: GroupSnapshot['causalRevision'],
    version: number
): RallarOverlayTopologySnapshot {
    const activeSessionIds = group.activeSessions
        .map((session) => session.sessionId)
        .toSorted();
    const nextHopsBySessionId = Object.fromEntries(
        activeSessionIds.map((sessionId, index) => [
            sessionId,
            [activeSessionIds[index - 1], activeSessionIds[index + 1]]
                .filter((peerId): peerId is string => peerId !== undefined)
                .toSorted()
        ])
    );
    return {
        sourceGroupStateCausalRevision: causalRevision,
        state: 'active',
        overlayId: toScopedOverlayId(group.group),
        groupRef: {
            applicationId: group.group.applicationId,
            workspaceId: group.group.workspaceId,
            groupId: group.group.groupId
        },
        name: group.group.displayName,
        topology: 'tree',
        activeSessionIds,
        nextHopsBySessionId,
        degreeLimit: 5,
        version,
        createdByClientId: 'server',
        createdAtEpochMs: 1,
        updatedAtEpochMs: version
    };
}

function auditStamp(atEpochMs: number): AuditStamp {
    return {
        atEpochMs,
        actor: { kind: 'principal', principalId: 'test' },
        reason: null,
        traceId: null,
        requestId: null
    };
}
