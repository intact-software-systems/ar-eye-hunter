import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import { createGroupSnapshot, mockGroupSnapshot, readRtcWaitMocks, resetRtcWaitTestRuntime } from '../rtc/browser-rtc-wait-test-runtime.ts';
import { createNativeRealtimeConnection, createNativeRealtimeLaneFixture } from './native-realtime-lane-fixture.ts';

installFakeBroadcastChannelPerTest();

const roomRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const laneId = 'realtime';
const desiredPeerIds = ['peer-a', 'peer-b'];
const observe = { connect: false, timeoutMs: 15_000 };

async function createPartiallyReadyRoom() {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    mockGroupSnapshot(createGroupSnapshot(roomRef.groupId, ['session-1', ...desiredPeerIds], roomRef));
    const connection = createNativeRealtimeConnection(laneId);
    const mocks = readRtcWaitMocks();
    mocks.initialiseApiMiddleware.mockResolvedValue({
        ...mocks.ctx,
        middleware: { ...mocks.ctx.middleware, webRtcConnectionService: connection.service }
    });
    const facade = createRallarFacade();
    onTestFinished(async () => {
        vi.useRealTimers();
        await facade.disconnect();
    });
    await facade.connect();
    const ready = await createNativeRealtimeLaneFixture('peer-a', laneId, { connection });
    const late = await createNativeRealtimeLaneFixture('peer-b', laneId, { connection, open: false });
    const room = facade.realtime.room<{ seq: number; }>({ roomRef, laneId });
    return { room, ready: ready.native, late: late.native };
}

describe('Scoped room sends with one late RTC lane', () => {
    beforeEach(resetRtcWaitTestRuntime);

    it('sends immediately to the ready subset by default', async () => {
        const { room, ready, late } = await createPartiallyReadyRoom();
        vi.useFakeTimers();
        const result = await room.send({ seq: 1 });
        expect(result).toMatchObject({ status: 'partial', desiredPeerIds, peerIds: ['peer-a'], readiness: undefined });
        expect(ready.sent).toEqual([JSON.stringify({ seq: 1 })]);
        expect(late.sent).toEqual([]);
    });

    it('observes the late lane opening and sends to both peers after an explicit wait', async () => {
        const { room, ready, late } = await createPartiallyReadyRoom();
        vi.useFakeTimers();
        const pending = room.wait(observe);
        await vi.advanceTimersByTimeAsync(9_700);
        await late.open();
        expect((await pending).rtc).toMatchObject({ state: 'open', readyPeerIds: desiredPeerIds });
        const result = await room.send({ seq: 1 });
        expect(result).toMatchObject({ status: 'sent', desiredPeerIds, peerIds: desiredPeerIds });
        expect(ready.sent).toEqual([JSON.stringify({ seq: 1 })]);
        expect(late.sent).toEqual([JSON.stringify({ seq: 1 })]);
    });

    it('rechecks the target set when a lane closes between a successful wait and send', async () => {
        const { room, late } = await createPartiallyReadyRoom();
        await late.open();
        expect((await room.wait(observe)).rtc.state).toBe('open');
        await late.close();
        const result = await room.send({ seq: 1 });
        expect(result).toMatchObject({ status: 'partial', desiredPeerIds, peerIds: ['peer-a'] });
    });

    it('reports timeout with the ready subset if the late lane never opens', async () => {
        const { room } = await createPartiallyReadyRoom();
        vi.useFakeTimers();
        const started = Date.now();
        const pending = room.wait(observe).then(({ rtc }) => ({ rtc, elapsed: Date.now() - started }));
        await vi.advanceTimersByTimeAsync(observe.timeoutMs);
        const { rtc, elapsed } = await pending;
        expect(elapsed).toBe(observe.timeoutMs);
        expect(rtc).toMatchObject({
            state: 'idle',
            reason: 'Room RTC wait ended with timeout.',
            desiredPeerIds,
            readyPeerIds: ['peer-a']
        });
    });
});
