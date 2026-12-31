import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { hydrateGroupTopologyOverlays } from '@shared-web/browser/state-read/hydrate-group-topology-overlays.ts';
import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { computeReplacedLayoutForwardingMs } from '@shared/multicast/room-authority/resolve-rtc-room-routing-edges.ts';
import { findGroupStateSnapshotByRef } from '@shared/repository/group-state-snapshots-repository.ts';

import { ORIGIN_ROOM, readCopies } from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import type { ConnectedRtcPage } from '../connection/connected-rtc-page-fixture.ts';
import {
    CHAIN,
    createLayout,
    createRelayedFrames,
    createRoom,
    CURRENT,
    FRAME_TYPE_ID,
    HELD,
    openPage,
    readAcceptedLayoutRevision,
    receiveRoom,
    REPLACED_LAYOUT_OVERLAP_MS,
    REPLACING,
    settle,
    type LayoutTree
} from './rtc-frame-between-layouts-fixture.ts';

/** A layout in which `g`, and no longer the page `y`, relays to `d`. */
const PAGE_AT_END: LayoutTree = { a: ['b', 'g'], b: ['a', 'y'], d: ['g'], g: ['a', 'd'], y: ['b'] };

describe('a relay that reads the layout again after its WebSocket reopened', () => {
    beforeEach(() => {
        // The server clock runs on `performance`; fake-indexeddb completes its requests on `setImmediate`, which stays real.
        vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('passes every live frame on while its room state still names the layout it holds', async () => {
        const frames = await createRelayedFrames('b', [1, 2, 3].map(createLiveFrame));
        const page = await openPage({ revision: HELD, tree: CHAIN, openPeerIds: ['b', 'd'] });
        await readReplacingLayout(page, CHAIN);

        for (const frame of frames.slice(0, 2)) {
            page.startReceive(frame, 'b');
            await settle();
            expect(readCopies(page.readSent('d'), frame)).toBe(1);
        }

        page.server.state = { ...page.server.state, snapshot: createRoom(CURRENT, REPLACING) };
        await receiveRoom(page);
        expect(readAcceptedLayoutRevision()).toEqual(REPLACING);
        page.startReceive(frames[2]!, 'b');
        await settle();

        expect(frames.map((frame) => readCopies(page.delivered, frame))).toEqual([1, 1, 1]);
        expect(frames.map((frame) => readCopies(page.readSent('d'), frame))).toEqual([1, 1, 1]);
    });

    it('passes a live frame on however long the layout its room state names takes, and over the older one no more past the overlap', async () => {
        const [beforeLayout, pastOverlap] = await createRelayedFrames('b', [1, 2].map(createLiveFrame));
        const page = await openPage({ revision: HELD, tree: CHAIN, openPeerIds: ['b', 'd'] });
        page.server.state = { ...page.server.state, snapshot: createRoom(CURRENT, REPLACING), isLayoutReadable: false };
        await receiveRoom(page);
        await vi.advanceTimersByTimeAsync(REPLACED_LAYOUT_OVERLAP_MS);

        page.startReceive(beforeLayout!, 'b');
        await settle();
        expect(readCopies(page.readSent('d'), beforeLayout!)).toBe(1);

        page.server.state = { ...page.server.state, isLayoutReadable: true };
        await readReplacingLayout(page, PAGE_AT_END);
        expect(readAcceptedLayoutRevision()).toEqual(REPLACING);
        await vi.advanceTimersByTimeAsync(computeReplacedLayoutForwardingMs(REPLACED_LAYOUT_OVERLAP_MS));
        page.startReceive(pastOverlap!, 'b');
        await settle();

        expect([beforeLayout!, pastOverlap!].map((frame) => readCopies(page.delivered, frame))).toEqual([1, 1]);
        expect([beforeLayout!, pastOverlap!].map((frame) => readCopies(page.readSent('d'), frame))).toEqual([1, 0]);
    });
});

/** The page reads the layout by HTTP, as after a reopened WebSocket, and the server has accepted `REPLACING` by then. */
async function readReplacingLayout(page: ConnectedRtcPage, tree: LayoutTree): Promise<void> {
    const layout = createLayout(REPLACING, tree);
    page.server.state = { ...page.server.state, planned: layout, accepted: layout };
    const [readThrough] = await hydrateGroupTopologyOverlays({
        groupSnapshots: [findGroupStateSnapshotByRef(ORIGIN_ROOM)!],
        sessionId: 'y',
        webRtcGroupManager: { notifyOverlayTopologyChanged: async () => {} },
        scope: ORIGIN_ROOM,
        apiRequest: { authSession: null }
    });
    expect(readThrough?.outcome).toBe('adopted');
}

/** A live send's frame: best effort, no receipt, and only the newest one still counts. */
function createLiveFrame(seq: number): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'position', resourceId: 'pose', contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: FRAME_TYPE_ID,
        resource: { seq },
        options: {
            reliability: 'best-effort',
            ack: 'none',
            ttlMs: 5_000,
            minSnapshotVersion: HELD.groupRevision,
            seq,
            orderingKey: 'pose',
            qos: { supersedence: { algo: 'latest-wins' } }
        }
    });
}
