import { beforeEach, describe, expect, it } from 'vitest';

import { BrowserStateCacheLifecycle } from '@shared-web/browser/state-cache/browser-state-cache-lifecycle.ts';
import { DeferredOverlayTopologies } from '@shared-web/browser/state-cache/deferred-overlay-topologies.ts';
import { adoptGroupSnapshotsFromHeartbeat } from '@shared-web/browser/state-cache/group-heartbeat-snapshot-adoption.ts';
import { adoptOverlayTopology } from '@shared-web/browser/state-cache/overlay-topology-message-dispatch.ts';
import { acceptAuthoritativeGroupStateSnapshot } from '@shared-web/browser/state-cache/state-cache-snapshot-adoption.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { toGroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import { findGroupStateSnapshotByRef, waitForGroupStateSnapshotChangesIdle } from '@shared/repository/group-state-snapshots-repository.ts';
import { findAcceptedOverlayById } from '@shared/repository/overlays-repository.ts';

import { configureTestCacheRepositories } from '../../configure-test-cache-repositories.ts';
import { SCOPE } from '../../shared-server/rallar-system/group-state/mutation/group-mutation-test-runtime.ts';
import {
    createReconnectGapRoom,
    RECONNECT_GAP_ROOM_REF,
    type ReconnectGapRoom
} from '../../shared-server/rallar-system/group-state/snapshot/reconnect-gap-fixture.ts';
import { createTopologySnapshot, createWebRtcGroupManager } from './browser-state-cache-lifecycle-fixtures.ts';

const PAGE_SESSION_ID = 'session-alice';
const overlayId = toScopedOverlayId(RECONNECT_GAP_ROOM_REF);

beforeEach(() => {
    configureTestCacheRepositories();
});

/** The snapshots are the server's own answers, and every step of the page is its production path; only RTC dialling is not. */
describe('a page that reconnects and reads its room before the presence summary follows', () => {
    it('keeps its layout when the answer is of a revision the page had not reached', async () => {
        const { room, layout } = await startPageWithLayout();
        // While the page is away the other player reconnects too, and the summary follows that.
        await room.connect('bob', 2, 1_000);
        await room.summarise(1_200);
        await room.connect('alice', 2, 2_000);

        await acceptRead(await room.get());
        expect.soft(findAcceptedOverlayById(overlayId)?.overlayVersion).toBe(layout.version);

        await room.summarise(2_300);
        await acceptRead(await room.get());
        const held = findGroupStateSnapshotByRef(RECONNECT_GAP_ROOM_REF);
        expect(held?.activeSessions.map((session) => session.generationId)).toEqual(['alice-generation-2', 'bob-generation-2']);
        expect(held?.group.acceptedLayoutIdentity).toEqual(toGroupLayoutIdentity(layout));
        expect(findAcceptedOverlayById(overlayId)?.overlayVersion).toBe(layout.version);
    });

    it('keeps its layout when the answer is of the revision it holds', async () => {
        const { room, layout } = await startPageWithLayout();
        await room.connect('alice', 2, 2_000);

        await acceptRead(await room.get());

        expect(findAcceptedOverlayById(overlayId)?.overlayVersion).toBe(layout.version);
    });

    it('keeps its layout when a heartbeat answers with the revision it holds and a later lease of the other player', async () => {
        const { room, layout } = await startPageWithLayout();
        const held = findGroupStateSnapshotByRef(RECONNECT_GAP_ROOM_REF)!;
        await room.connect('alice', 2, 2_000);
        await room.serviceAt(2_100).heartbeatPresenceSession(SCOPE, RECONNECT_GAP_ROOM_REF.groupId, 'session-bob', {
            generationId: 'bob-generation-1',
            publicationKey: null,
            actorPrincipalId: 'bob',
            lastHeartbeatAtEpochMs: room.startedAtEpochMs + 2_100,
            expiresAtEpochMs: room.startedAtEpochMs + 602_100,
            requestId: 'heartbeat-bob'
        });

        adoptGroupSnapshotsFromHeartbeat([held], [await room.get()]);
        await waitForGroupStateSnapshotChangesIdle();

        expect(findAcceptedOverlayById(overlayId)?.overlayVersion).toBe(layout.version);
    });

    it('drops its layout once it is removed from the room', async () => {
        const { room } = await startPageWithLayout('session-bob');
        await room.connect('bob', 2, 2_000);
        await room.serviceAt(3_000).removeGroupMember(SCOPE, RECONNECT_GAP_ROOM_REF.groupId, 'bob', {
            actorPrincipalId: 'alice',
            requestId: 'kick-bob'
        });

        await acceptRead(await room.get());

        expect(findAcceptedOverlayById(overlayId)).toBeUndefined();
    });
});

interface PageWithLayout {
    readonly room: ReconnectGapRoom;
    readonly layout: RallarOverlayTopologySnapshot;
}

async function startPageWithLayout(sessionId: string = PAGE_SESSION_ID): Promise<PageWithLayout> {
    const room = await createReconnectGapRoom();
    const planned = await room.get();
    const layout: RallarOverlayTopologySnapshot = {
        ...createTopologySnapshot(planned, planned.causalRevision, 7),
        activeSessionIds: ['session-alice', 'session-bob'],
        nextHopsBySessionId: { 'session-alice': ['session-bob'], 'session-bob': ['session-alice'] }
    };
    await room.overwriteGroup({ acceptedLayoutIdentity: toGroupLayoutIdentity(layout) });

    const webRtcGroupManager = createWebRtcGroupManager();
    const principalId = sessionId.replace('session-', '');
    await new BrowserStateCacheLifecycle().hydrate({
        webRtcGroupManager,
        clientData: { clientId: principalId, sessionId, isOnline: true },
        clientSnapshots: [],
        groupSnapshots: [await room.get()],
        options: { scope: SCOPE },
        groupStateDiagnostics: () => undefined
    });
    await adoptOverlayTopology({
        topology: layout,
        sessionId,
        adoption: 'publication',
        deferredTopologies: new DeferredOverlayTopologies(),
        webRtcGroupManager
    });
    expect(findAcceptedOverlayById(overlayId)?.overlayVersion).toBe(layout.version);
    return { room, layout };
}

async function acceptRead(snapshot: GroupSnapshot): Promise<void> {
    await acceptAuthoritativeGroupStateSnapshot(snapshot, SCOPE);
    await waitForGroupStateSnapshotChangesIdle();
}
