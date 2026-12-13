import {
    beforeEach,
    expect,
    it
} from 'vitest';

import {
    events,
    facade,
    loadRuntime,
    resetFacade
} from './browser-rallar-runtime-test-harness.ts';

const connection = {
    connection: 'rtc',
    rallar: { apiBaseUrl: 'https://api.example.test', username: 'alice', password: 'fixture' }
};
const roomRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const started = 'rallar.browser.realtime.send_started';

beforeEach(resetFacade);

it.each([
    { source: 'room-ready', requested: undefined, expected: ['ready'] },
    { source: 'explicit', requested: ['pending', 'outside'], expected: ['pending', 'outside'] }
])('keeps the $source selection at send start distinct from completed rows and later room state', async ({ source, requested, expected }) => {
    const runtime = await loadRuntime();
    await runtime.connect(connection);
    const idle = facade.rallar.rtc.roomStatus(roomRef);
    const desiredPeerIds = ['ready', 'pending'];
    const readyPeerIds = ['ready'];
    const reads: Array<{ room: typeof roomRef | string; laneId?: string; }> = [];
    facade.behavior.rtcRoomStatus.mockImplementation((room, options) => {
        reads.push({ room, laneId: options?.laneId });
        return { ...idle, roomRef, rtc: { ...idle.rtc, laneId: 'updates', state: 'partial', desiredPeerIds, readyPeerIds } };
    });
    const details = {
        roomRef,
        roomId: 'room',
        laneId: 'updates',
        peerIds: expected,
        selection: { source, room: { state: 'partial', desiredPeerIds: ['ready', 'pending'], readyPeerIds: ['ready'] } }
    };
    facade.behavior.realtimeSend.mockImplementation(async () => {
        expect(events.find((event) => event.topic === started)?.data).toMatchObject(details);
        desiredPeerIds.length = 0;
        readyPeerIds.length = 0;
        requested?.push('later');
        return [{ peerId: expected[0], laneId: 'updates', result: { status: 'closed', bufferedAmount: 0, reason: 'revoked' } }];
    });

    const result = await runtime.send({ roomRef, laneId: 'updates', peerIds: requested, data: 'message' });

    expect(reads).toEqual([{ room: roomRef, laneId: 'updates' }]);
    expect(facade.records.realtimeSends[0][0].peerIds).toEqual(expected);
    expect(events.find((event) => event.topic === started)?.data).toMatchObject(details);
    expect(result).toMatchObject({ ...details, results: [{ peerId: expected[0], result: { status: 'closed' } }] });
    expect(events.find((event) => event.topic === 'rallar.browser.realtime.send_completed')?.data).toMatchObject(details);
    await runtime.close();
});

it('permits explicit sends without a room observation but fails when implicit selection needs that observation', async () => {
    const runtime = await loadRuntime();
    await runtime.connect(connection);
    facade.behavior.rtcRoomStatus.mockImplementation(() => {
        throw new Error('room unavailable');
    });

    const result = await runtime.send({ roomId: 'room', peerIds: ['chosen'], data: 'message' });

    expect(result).toMatchObject({ status: 'no-peers', results: [], peerIds: ['chosen'], selection: { source: 'explicit' } });
    expect(result).not.toHaveProperty('selection.room');
    await expect(runtime.send({ roomId: 'room', data: 'message' })).rejects.toThrow('room unavailable');
    expect(events.find((event) => event.topic === 'rallar.browser.realtime.send_failed')).toMatchObject({ roomId: 'room' });
    await runtime.close();
});

it('records unscoped global readiness without assigning a room or inventing a result', async () => {
    const runtime = await loadRuntime();
    await runtime.connect(connection);
    const readyPeerIds = ['global'];
    facade.behavior.rtcStatus.mockReturnValue({ ...facade.rallar.rtc.status(), readyPeerIds });

    const result = await runtime.send({ data: 'message' });
    readyPeerIds.length = 0;

    const details = { laneId: 'realtime', peerIds: ['global'], selection: { source: 'global-ready' } };
    expect(result).toMatchObject({ ...details, status: 'no-peers', results: [] });
    expect(result).not.toHaveProperty('selection.room');
    expect(events.find((event) => event.topic === started)?.data).toMatchObject(details);
    await runtime.close();
});
