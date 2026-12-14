import {
    beforeEach,
    expect,
    it,
    vi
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
const acceptedLayoutIdentity = { groupRevision: 35, presenceRevision: 7, version: 7, state: 'active' as const };
const waitingSend = { roomRef, laneId: 'updates', data: 'control', waitForReadyPeersMs: 15000 };
const coordinatedSend = { ...waitingSend, layoutBarrierId: 'mixed-layout' };

beforeEach(resetFacade);

it.each([20, 'application-field'])('keeps waitForReadyPeersMs=%s in bare application data', async (waitForReadyPeersMs) => {
    const runtime = await loadRuntime();
    await runtime.connect(connection);
    const data = { domain: 1, waitForReadyPeersMs, layoutBarrierId: 42 };
    await runtime.send(data);
    expect(facade.records.realtimeSends[0][0].data).toEqual(data);
    expect(facade.records.rtcRoomWaits).toEqual([]);
    await runtime.close();
});

function createRoomStatus(readyPeerIds: string[], desiredPeerIds = ['ready', 'late']) {
    const idle = facade.rallar.rtc.roomStatus(roomRef);
    const state = readyPeerIds.length === desiredPeerIds.length ? 'open' : 'connecting';
    return { ...idle, roomRef, rtc: { ...idle.rtc, state, laneId: 'updates', desiredPeerIds, readyPeerIds, acceptedLayoutIdentity } } as const;
}

it('samples each barrier round and sends only after release on the agreed layout', async () => {
    const runtime = await loadRuntime();
    await runtime.connect(connection);
    const pending = createRoomStatus(['ready']);
    const open = createRoomStatus(['ready', 'late']);
    facade.behavior.rtcRoomStatus.mockReturnValue(pending);
    const deadline = Date.now() + 10000;
    const release = Promise.withResolvers<void>();
    const sending = runtime.send(coordinatedSend, deadline, undefined, async (id, read, until, signal) => {
        expect(id).toBe('mixed-layout');
        expect(until).toBe(deadline);
        expect(signal.aborted).toBe(false);
        const first = read();
        expect(first).toEqual({
            agentId: 'session-1',
            state: 'connecting',
            acceptedLayoutIdentity,
            desiredPeerIds: ['ready', 'late'],
            readyPeerIds: ['ready']
        });
        facade.behavior.rtcRoomStatus.mockReturnValue(open);
        await release.promise;
        return read();
    });
    expect(facade.records.realtimeSends).toEqual([]);
    expect(facade.records.rtcRoomWaits).toEqual([]);
    release.resolve();
    await expect(sending).resolves.toMatchObject({ peerIds: ['ready', 'late'] });
    expect(facade.records.realtimeSends).toHaveLength(1);
    await runtime.close();
});

it.each(
    [
        ['missing-port', /layoutBarrierId/],
        ['timeout', /timed out/],
        ['cancelled', /abort/i],
        ['changed', /no longer ready/],
        ['different-session', /no longer ready/],
        ['inactive', /active layout/],
        ['wrong-room', /room lane/],
        ['wrong-lane', /room lane/]
    ] as const
)(
    'cannot bypass coordinated readiness on %s even when the local room is ready',
    async (scenario, failure) => {
        const runtime = await loadRuntime();
        await runtime.connect(connection);
        const open = createRoomStatus(['ready', 'late']);
        facade.behavior.rtcWaitForRoom.mockResolvedValue(open);
        const nextLayout = { ...open.rtc, acceptedLayoutIdentity: { ...acceptedLayoutIdentity, presenceRevision: 8 } };
        facade.behavior.rtcRoomStatus.mockReturnValue(scenario === 'changed' ? { ...open, rtc: nextLayout } : open);
        const observed = {
            ...open,
            roomRef: scenario === 'wrong-room' ? { ...roomRef, workspaceId: 'other' } : roomRef,
            rtc: scenario === 'wrong-lane' ? { ...open.rtc, laneId: 'other' } : open.rtc
        };
        facade.behavior.rtcRoomStatus.mockReturnValueOnce(observed);
        const cancellation = new AbortController();
        const send = runtime.send(
            coordinatedSend,
            undefined,
            cancellation.signal,
            scenario === 'missing-port' ? undefined : async (_, read) => {
                if (scenario === 'timeout') {
                    throw new Error('Barrier timed out');
                }
                const observation = read();
                if (scenario === 'different-session') {
                    return { ...observation, agentId: 'another-session' };
                }
                if (scenario === 'inactive') {
                    return { ...observation, acceptedLayoutIdentity: undefined };
                }
                if (scenario === 'cancelled') {
                    cancellation.abort();
                }
                return observation;
            }
        );
        await expect(send).rejects.toThrow(failure);
        expect(facade.records.realtimeSends).toEqual([]);
        expect(events.some((event) => event.topic === started)).toBe(false);
        await runtime.close();
    }
);

it.each([{ layoutBarrierId: '' }, { layoutBarrierId: ' ' }, { layoutBarrierId: 1 }, { waitForReadyPeersMs: undefined }])(
    'rejects invalid layout barrier configuration %o before any wait or send',
    async (invalid) => {
        const runtime = await loadRuntime();
        await runtime.connect(connection);
        await expect(runtime.send({ ...coordinatedSend, ...invalid })).rejects.toThrow(/layoutBarrierId/);
        expect(facade.records.rtcRoomWaits).toEqual([]);
        expect(facade.records.realtimeSends).toEqual([]);
        await runtime.close();
    }
);

it('waits for a late desired neighbor on the scoped lane before selecting and sending once', async () => {
    const runtime = await loadRuntime();
    await runtime.connect(connection);
    const pending = createRoomStatus(['ready']);
    const open = createRoomStatus(['ready', 'late']);
    const ready = Promise.withResolvers<typeof open>();
    facade.behavior.rtcRoomStatus.mockReturnValue(pending);
    facade.behavior.rtcWaitForRoom.mockReturnValue(ready.promise);

    const sending = runtime.send(waitingSend, Date.now() + 18000);
    expect(facade.records.realtimeSends).toEqual([]);
    expect(events.some((event) => event.topic === started)).toBe(false);
    expect(facade.records.rtcRoomWaits).toEqual([[roomRef, {
        laneId: 'updates',
        connect: false,
        timeoutMs: 15000,
        signal: expect.any(AbortSignal)
    }]]);
    facade.behavior.rtcRoomStatus.mockReturnValue(open);
    ready.resolve(open);

    const result = await sending;
    expect(facade.records.realtimeSends).toHaveLength(1);
    expect(facade.records.realtimeSends[0][0]).toMatchObject({ roomRef, laneId: 'updates', peerIds: ['ready', 'late'] });
    expect(result).toMatchObject({ selection: { source: 'room-ready', room: { state: 'open', acceptedLayoutIdentity } }, peerIds: ['ready', 'late'] });
    await runtime.close();
});

it.each(
    [
        'timeout',
        'stale',
        'empty',
        'replaced',
        'wrong-lane',
        'wrong-room',
        'stale-room',
        'stale-lane',
        'layout-changed',
        'layout-absent',
        'layout-removed'
    ] as const
)(
    'refuses to send to a partial or stale ready set on %s',
    async (scenario) => {
        const runtime = await loadRuntime();
        await runtime.connect(connection);
        const open = createRoomStatus(['ready', 'late']);
        const pending = createRoomStatus(['ready']);
        const wrongRoom = { ...open, roomRef: { ...roomRef, workspaceId: 'other' } };
        const wrongLane = { ...open, rtc: { ...open.rtc, laneId: 'messages' } };
        const nextLayout = { ...open, rtc: { ...open.rtc, acceptedLayoutIdentity: { ...acceptedLayoutIdentity, groupRevision: 37 } } };
        const missing = { ...open, rtc: { ...open.rtc, acceptedLayoutIdentity: undefined } };
        const removed = { ...open, rtc: { ...open.rtc, acceptedLayoutIdentity: { ...acceptedLayoutIdentity, state: 'removed' as const } } };
        const [wait, current] = {
            timeout: [pending, open],
            stale: [open, pending],
            empty: [open, createRoomStatus([], [])],
            replaced: [open, createRoomStatus(['ready', 'other'], ['ready', 'other'])],
            'layout-changed': [open, nextLayout],
            'layout-absent': [missing, missing],
            'layout-removed': [removed, removed],
            'wrong-room': [wrongRoom, open],
            'wrong-lane': [wrongLane, open],
            'stale-room': [open, wrongRoom],
            'stale-lane': [open, wrongLane]
        }[scenario];
        facade.behavior.rtcWaitForRoom.mockResolvedValue(wait);
        facade.behavior.rtcRoomStatus.mockReturnValue(current);

        await expect(runtime.send(waitingSend)).rejects.toThrow(/ready/i);
        expect(facade.records.realtimeSends).toEqual([]);
        expect(events.some((event) => event.topic === started)).toBe(false);
        expect(events.some((event) => event.topic === 'rallar.browser.realtime.send_failed')).toBe(true);
        await runtime.close();
    }
);

it.each(['command', 'close'])('fences a late successful room wait after %s cancellation', async (source) => {
    const runtime = await loadRuntime();
    await runtime.connect(connection);
    const open = createRoomStatus(['ready', 'late']);
    const ready = Promise.withResolvers<typeof open>();
    const cancellation = new AbortController();
    facade.behavior.rtcWaitForRoom.mockReturnValue(ready.promise);
    facade.behavior.rtcRoomStatus.mockReturnValue(open);
    const sending = runtime.send(waitingSend, undefined, cancellation.signal);
    if (source === 'command') {
        cancellation.abort();
    }
    else {
        await runtime.close();
    }
    ready.resolve(open);
    await expect(sending).rejects.toThrow();
    expect(facade.records.rtcRoomWaits[0][1]?.signal?.aborted).toBe(true);
    expect(facade.records.realtimeSends).toEqual([]);
    await runtime.close();
});

it('caps the wait at the remaining command budget and refuses a late open result', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
        const runtime = await loadRuntime();
        await runtime.connect(connection);
        const open = createRoomStatus(['ready', 'late']);
        facade.behavior.rtcRoomStatus.mockReturnValue(open);
        const deadline = Date.now() + 500;
        facade.behavior.rtcWaitForRoom.mockImplementation(async () => {
            vi.setSystemTime(deadline);
            return open;
        });
        await expect(runtime.send(waitingSend, deadline)).rejects.toThrow(/ready/i);
        expect(facade.records.rtcRoomWaits[0][1]?.timeoutMs).toBe(500);
        await expect(runtime.send(waitingSend, deadline)).rejects.toThrow(/ready/i);
        expect(facade.records.realtimeSends).toEqual([]);
        await runtime.close();
    }
    finally {
        vi.useRealTimers();
    }
});

it.each([
    { waitForReadyPeersMs: 0 },
    { waitForReadyPeersMs: 15001 },
    { waitForReadyPeersMs: 0.5 },
    { waitForReadyPeersMs: '15000' },
    { roomRef: undefined },
    { roomId: 'other' },
    { peerIds: ['chosen'] },
    { remotePeerId: 'chosen' },
    { nextHopPeerIds: ['chosen'] }
])('rejects an invalid implicit room wait before sending %o', async (invalid) => {
    const runtime = await loadRuntime();
    await runtime.connect(connection);
    await expect(runtime.send({ ...waitingSend, ...invalid })).rejects.toThrow(/waitForReadyPeersMs/);
    expect(facade.records.rtcRoomWaits).toEqual([]);
    expect(facade.records.realtimeSends).toEqual([]);
    await runtime.close();
});

it.each([{ transport: 'messages.rtc' }, { transport: 'messages.ws' }, { peerIds: ['explicit'] }] as const)(
    'rejects readiness for a connection with incompatible routing %o',
    async (routing) => {
        const runtime = await loadRuntime();
        await runtime.connect({ ...connection, rallar: { ...connection.rallar, typeId: 'test', ...routing } });
        await expect(runtime.send(waitingSend)).rejects.toThrow(/waitForReadyPeersMs/);
        expect(facade.records.rtcRoomWaits).toEqual([]);
        expect(facade.records.realtimeSends).toEqual([]);
        await runtime.close();
    }
);

it.each([
    { source: 'room-ready', requested: undefined, expected: ['ready'] },
    { source: 'explicit', requested: ['pending', 'outside'], expected: ['pending', 'outside'] }
])('keeps the $source selection at send start distinct from completed rows and later room state', async ({ source, requested, expected }) => {
    const runtime = await loadRuntime();
    await runtime.connect(connection);
    const idle = facade.rallar.rtc.roomStatus(roomRef);
    const desiredPeerIds = ['ready', 'pending'];
    const observedLayout = { ...acceptedLayoutIdentity };
    const readyPeerIds = ['ready'];
    const reads: Array<{ room: typeof roomRef | string; laneId?: string; }> = [];
    facade.behavior.rtcRoomStatus.mockImplementation((room, options) => {
        reads.push({ room, laneId: options?.laneId });
        return {
            ...idle,
            roomRef,
            rtc: { ...idle.rtc, laneId: 'updates', state: 'degraded', desiredPeerIds, readyPeerIds, acceptedLayoutIdentity: observedLayout }
        };
    });
    const details = {
        roomRef,
        roomId: 'room',
        laneId: 'updates',
        peerIds: expected,
        selection: { source, room: { state: 'degraded', desiredPeerIds: ['ready', 'pending'], readyPeerIds: ['ready'], acceptedLayoutIdentity } }
    };
    facade.behavior.realtimeSend.mockImplementation(async () => {
        expect(events.find((event) => event.topic === started)?.data).toMatchObject(details);
        desiredPeerIds.length = 0;
        observedLayout.version = 8;
        readyPeerIds.length = 0;
        requested?.push('later');
        return [{ peerId: expected[0], laneId: 'updates', result: { status: 'closed', bufferedAmount: 0, reason: 'revoked' } }];
    });

    const result = await runtime.send({ roomRef, laneId: 'updates', peerIds: requested, data: 'message' });

    expect(reads).toEqual([{ room: roomRef, laneId: 'updates' }]);
    expect(facade.records.rtcRoomWaits).toEqual([]);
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
