import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { RoomDirectorOperations } from '@shared-web/browser/director/room-director-operations.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { toDirectedGroupSnapshot } from '../../shared/to-directed-group-snapshot.ts';
import { createGroupSnapshotFixture } from '../authoritative-group-fixtures.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import { groupSnapshotResponse, withGroupCausalRevision } from '../state-cache/browser-state-cache-lifecycle-fixtures.ts';
import {
    createRoomEvent,
    dispatchRoomWsMessage,
    resetRoomEventTestRuntime,
    toRoomEventEnvelopeMessage
} from './room-event-test-runtime.ts';

const room = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };

installFakeBroadcastChannelPerTest();
beforeEach(() => {
    resetRoomEventTestRuntime();
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible', querySelector: () => null }));
    vi.stubGlobal('navigator', { onLine: true });
    configureApiClient({ apiBaseUrl: '' });
});
afterEach(() => vi.unstubAllGlobals());

function directedRoom(revision: number, succession: Partial<RoomDirectorSuccession>): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({ ...room, sessionIds: ['session-1'] });
    return withGroupCausalRevision(
        toDirectedGroupSnapshot(snapshot, succession),
        { groupRevision: revision, presenceRevision: 1 }
    );
}

async function announce(snapshot: GroupSnapshot): Promise<void> {
    const revision = snapshot.causalRevision.groupRevision;
    const event = createRoomEvent({
        groupId: room.groupId,
        eventId: `event-${revision}`,
        eventType: 'group-updated',
        snapshotVersion: revision
    });
    const message = toRoomEventEnvelopeMessage(
        { ...event, causalRevision: snapshot.causalRevision },
        { group: snapshot.group }
    );
    await dispatchRoomWsMessage({ ...message, targets: { mode: 'broadcast', scope: 'room', groupRef: room } });
}

it('reports a lost director and stays quiet about a later lease that rides on another change', async () => {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const facade = createRallarFacade();
    facade.setDefaults(room);
    await facade.connect();
    vi.spyOn(facade.ws, 'status').mockReturnValue({ ...facade.ws.status(), isOpen: true });
    let stored = directedRoom(1, { directorLeaseExpiresAtEpochMs: 1_000 });
    vi.stubGlobal('fetch', async () => groupSnapshotResponse(stored));
    const observed: RoomDirectorOperations.Observation[] = [];
    const stop = facade.rooms.watchDirector(room, (observation) => observed.push(observation));
    try {
        await vi.waitFor(() => expect(observed.at(-1)?.status).toBe('current'));
        const observations = observed.length;

        stored = directedRoom(2, { directorLeaseExpiresAtEpochMs: 2_000 });
        await announce(stored);
        expect(observed).toHaveLength(observations);

        const loss = { directorEpoch: 1, lostAtEpochMs: 2_000, reconnectUntilEpochMs: 2_010, deputyUntilEpochMs: 2_010, declined: false };
        stored = directedRoom(3, { revision: 2, directorLeaseExpiresAtEpochMs: 2_000, loss });
        await announce(stored);
        await vi.waitFor(() => expect(observed.at(-1)).toMatchObject({ status: 'current', value: { revision: 3, succession: { loss } } }));
    }
    finally {
        stop();
    }
});
