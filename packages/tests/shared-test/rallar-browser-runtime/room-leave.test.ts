import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';
import { toOriginSnapshotAfterLeave } from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { facade, loadRuntime, resetFacade } from './browser-rallar-runtime-test-harness.ts';

const CONNECTION = {
    connection: 'aliceRtc',
    actor: 'alice',
    rallar: {
        apiBaseUrl: 'https://api.example.test',
        applicationId: 'rallar-server',
        workspaceId: 'default',
        username: 'alice',
        password: 'secret'
    }
} as const;

beforeEach(() => {
    resetFacade();
});

afterEach(() => {
    vi.unstubAllGlobals();
});

it('leaves the room its connection names through the page\'s own leave and reports its own member status there', async () => {
    const room = createGroupSnapshotFixture({
        applicationId: 'rallar-server',
        workspaceId: 'default',
        groupId: 'room-1',
        sessionIds: [facade.session.clientId, 'client-2']
    });
    facade.behavior.roomLeave.mockResolvedValue(toOriginSnapshotAfterLeave(room, facade.session.clientId));
    const runtime = await loadRuntime();
    await runtime.connect({ ...CONNECTION, roomId: 'room-1' });

    expect(await runtime.leaveRoom()).toEqual({ roomId: 'room-1', memberStatus: 'left' });
    expect(facade.records.roomLeaves).toEqual([[expect.objectContaining({
        roomId: 'room-1',
        roomRef: { applicationId: 'rallar-server', workspaceId: 'default', groupId: 'room-1' },
        clearCurrent: true
    })]]);
});

it('reports no member status when the leave answers no room snapshot', async () => {
    const runtime = await loadRuntime();
    await runtime.connect({ ...CONNECTION, roomId: 'room-1' });

    expect(await runtime.leaveRoom()).toEqual({ roomId: 'room-1', memberStatus: null });
});

it('refuses to leave for a connection that names no room', async () => {
    const runtime = await loadRuntime();
    await runtime.connect(CONNECTION);

    await expect(runtime.leaveRoom()).rejects.toThrow('rooms.leave needs a connection that names a room.');
    expect(facade.records.roomLeaves).toEqual([]);
});
