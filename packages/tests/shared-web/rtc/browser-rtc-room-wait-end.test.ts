import { describe, expect, it } from 'vitest';

import type { RallarRtcRoomLaneWaitResult, RallarRtcStatus } from '@shared-web/browser/rallar-rtc-facade.ts';
import type { BrowserRoomTransportTarget } from '@shared-web/browser/rooms/room-group-state-translation.ts';
import { BrowserRtcRoomRuntime } from '@shared-web/browser/rtc/browser-rtc-room-runtime.ts';

const LANE_ID = 'reliable';
const ROOM = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const ABSENT_TARGET: BrowserRoomTransportTarget = { acceptedLayoutCoversCurrentPresence: false, peerIds: [], sendPeerIds: [] };

function roomTarget(...peerIds: readonly string[]): BrowserRoomTransportTarget {
    return { transportState: 'flowing', acceptedLayoutCoversCurrentPresence: true, peerIds, sendPeerIds: peerIds };
}

/** The room as the page sees it; every lane wait ends when the test ends it. */
class RoomPage {
    isConnected = true;
    isInRoom = true;
    target = roomTarget('peer-a');
    readyPeerIds: readonly string[] = [];
    readonly runtime: BrowserRtcRoomRuntime;
    private readonly listeners = new Set<() => void | Promise<void>>();
    private readonly lanes = Promise.withResolvers<RallarRtcRoomLaneWaitResult>();

    constructor() {
        const subscribe = (listener: () => void | Promise<void>): () => void => {
            this.listeners.add(listener);
            return () => this.listeners.delete(listener);
        };
        this.runtime = new BrowserRtcRoomRuntime({
            isConnected: () => this.isConnected,
            readWsStatus: () => ({
                connectState: 'connected',
                readyState: 'open',
                isOpen: true,
                reconnecting: false,
                reconnectEnabled: true,
                reconnectAttempts: 0,
                maxReconnectAttempts: 1,
                reconnectExhausted: false
            }),
            readRtcStatus: () => this.readRtcStatus(),
            subscribeRtcStatus: (_laneId, listener) => subscribe(listener),
            subscribeRoomTransportTarget: (_room, listener) => subscribe(listener),
            isInRoom: () => this.isInRoom,
            resolveRoomTransportTarget: () => this.target,
            resolveRoomRef: () => ROOM,
            toRoomId: () => ROOM.groupId,
            resolveWaitTimeoutMs: (timeoutMs) => timeoutMs,
            waitForRoomLane: (_room, _laneId, options) => {
                options.signal?.addEventListener('abort', () => this.endLanes('aborted'), { once: true });
                return this.lanes.promise;
            }
        });
    }

    change(change: Partial<Pick<RoomPage, 'isConnected' | 'isInRoom' | 'target' | 'readyPeerIds'>>): void {
        Object.assign(this, change);
        for (const listener of [...this.listeners]) {
            void listener();
        }
    }

    endLanes(status: RallarRtcRoomLaneWaitResult['status']): void {
        this.lanes.resolve({
            transport: 'rtc',
            roomId: ROOM.groupId,
            laneId: LANE_ID,
            status,
            rtcStatus: this.readRtcStatus(),
            ready: [],
            notReady: [],
            readyPeerIds: this.readyPeerIds,
            notReadyPeerIds: [],
            missingPeerIds: [],
            extraPeerIds: [],
            observedCount: this.readyPeerIds.length
        });
    }

    private readRtcStatus(): RallarRtcStatus {
        return {
            laneId: LANE_ID,
            knownPeerIds: this.target.peerIds,
            activePeerIds: this.readyPeerIds,
            readyPeerIds: this.readyPeerIds,
            peerIdsWithNoReconnectableLanes: [],
            peers: []
        };
    }
}

async function waitForNextTask(): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

const STAGES = [
    {
        stage: 'the room has too few peers',
        start: async (page: RoomPage, signal: AbortSignal) => page.runtime.wait(ROOM, { minReadyPeers: 2, timeoutMs: 2_000, signal })
    },
    {
        stage: 'the lanes of its peers have ended',
        start: async (page: RoomPage, signal: AbortSignal) => {
            const pending = page.runtime.wait(ROOM, { minReadyPeers: 1, timeoutMs: 2_000, signal });
            page.endLanes('not-ready');
            await waitForNextTask();
            return await pending;
        }
    },
    {
        stage: 'it watches without connecting, from before the page entered',
        start: async (page: RoomPage, signal: AbortSignal) => {
            const target = page.target;
            page.change({ isInRoom: false, target: ABSENT_TARGET });
            const pending = page.runtime.wait(ROOM, { connect: false, minReadyPeers: 1, timeoutMs: 2_000, signal });
            page.change({ isInRoom: true, target });
            return await pending;
        }
    }
] as const;

const ENDS = [
    {
        end: 'the page leaves the room',
        reason: 'Room has no RTC peer targets.',
        apply: (page: RoomPage) => page.change({ isInRoom: false, target: ABSENT_TARGET })
    },
    {
        end: 'Rallar disconnects',
        reason: 'Room RTC wait ended with not-connected.',
        apply: (page: RoomPage) => page.change({ isConnected: false })
    },
    {
        end: 'the room is halted',
        reason: 'Room RTC is halted by authoritative group state.',
        apply: (page: RoomPage) => page.change({ target: { ...page.target, transportState: 'halted' } })
    },
    {
        end: 'the caller aborts',
        reason: 'Room RTC wait ended with aborted.',
        apply: (_page: RoomPage, controller: AbortController) => controller.abort()
    }
] as const;

describe('Rallar RTC room wait for a minimum of ready peers', () => {
    it.each(STAGES.flatMap((stage) => ENDS.map((end) => ({ ...stage, ...end }))))(
        'ends at once when $end while $stage',
        async ({ start, apply, reason }) => {
            const page = new RoomPage();
            const controller = new AbortController();
            const startedAtMs = performance.now();
            const pending = start(page, controller.signal);
            await waitForNextTask();
            await waitForNextTask();

            apply(page, controller);

            expect((await pending).rtc.reason).toBe(reason);
            expect(performance.now() - startedAtMs).toBeLessThan(1_000);
        }
    );

    it('goes on while the page returns to the room after a dropped connection', async () => {
        const page = new RoomPage();
        const target = page.target;
        const pending = page.runtime.wait(ROOM, { minReadyPeers: 1, timeoutMs: 2_000 });
        page.change({ target: ABSENT_TARGET });
        page.endLanes('empty');
        await waitForNextTask();
        page.change({ target, readyPeerIds: ['peer-a'] });

        await expect(pending).resolves.toMatchObject({ rtc: { state: 'open', readyPeerIds: ['peer-a'] } });
    });

    it('goes on for the rest of its minimum when one peer is ready and the lane of another ended', async () => {
        const page = new RoomPage();
        page.change({ target: roomTarget('peer-a', 'peer-b') });
        const pending = page.runtime.wait(ROOM, { minReadyPeers: 2, timeoutMs: 2_000 });
        page.change({ readyPeerIds: ['peer-a'] });
        page.endLanes('partial');
        await waitForNextTask();
        page.change({ readyPeerIds: ['peer-a', 'peer-b'] });

        await expect(pending).resolves.toMatchObject({ rtc: { state: 'open', readyPeerIds: ['peer-a', 'peer-b'] } });
    });
});
