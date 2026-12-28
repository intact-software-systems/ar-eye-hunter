import { beforeEach, describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toRtcRouteNeed, type RtcRouteNeed } from '@shared/multicast/route-need/rtc-route-need.ts';

import {
    acceptMeshLayout,
    createLayoutMesh,
    exchangeUntilQuiet,
    openMeshEdge,
    toAcceptedLayout,
    toOpenEdgePeerIds,
    type LayoutMesh,
    type RoomLayout
} from '../rtc-layout-mesh-fixture.ts';
import { createOriginSnapshot, enqueueAndDrain, ORIGIN_ROOM, useFakeClock } from '../rtc-origin-overlay-fixture.ts';

/**
 * A room whose new layout needs a connection that opens late (D1439). Each page keeps serving the route before it for as
 * long as a page says that the new one does not work there.
 */

const STEP_MS = 2_000;
/** The served layout overlap: a page takes copies over the replaced layout for this long, and forwards for half of it. */
const OVERLAP_MS = 15_000;
/** Nothing differs from a room without a late connection before this. */
const BEFORE_FORWARDING_ENDS_MS = 6_000;

/** `d` moves from below `b` to below `c`, and the connection from `c` to `d` opens late. */
const NEAR_IDS = ['a', 'b', 'c', 'd', 'e'];
const NEAR_BEFORE: RoomLayout = { version: 1, tree: { a: ['b', 'c'], b: ['a', 'd'], c: ['a'], d: ['b', 'e'], e: ['d'] } };
const NEAR_AFTER: RoomLayout = { version: 2, tree: { a: ['b', 'c'], b: ['a'], c: ['a', 'd'], d: ['c', 'e'], e: ['d'] } };

/** `d` moves below `f`, `f` below `c`. Only `c` and `f` see the late connection, and `b`, which served `d`, is next to neither. */
const FAR_IDS = ['a', 'b', 'c', 'd', 'f', 'g', 'r'];
const FAR_BEFORE: RoomLayout = {
    version: 1,
    tree: { a: ['r'], b: ['d', 'r'], c: ['r'], d: ['b'], f: ['g'], g: ['f', 'r'], r: ['a', 'b', 'c', 'g'] }
};
const FAR_AFTER: RoomLayout = {
    version: 2,
    tree: { a: ['r'], b: ['r'], c: ['f', 'r'], d: ['f'], f: ['c', 'd'], g: ['r'], r: ['a', 'b', 'c', 'g'] }
};

interface LateConnection {
    readonly sessionIds: readonly string[];
    readonly before: RoomLayout;
    readonly after: RoomLayout;
    readonly lateEdge: readonly [string, string];
}

const NEAR: LateConnection = { sessionIds: NEAR_IDS, before: NEAR_BEFORE, after: NEAR_AFTER, lateEdge: ['c', 'd'] };
const FAR: LateConnection = { sessionIds: FAR_IDS, before: FAR_BEFORE, after: FAR_AFTER, lateEdge: ['c', 'f'] };

function createMesh({ sessionIds, before, after, lateEdge }: LateConnection): LayoutMesh {
    const trees = [before.tree, after.tree];
    const toLate = (sessionId: string) => lateEdge.includes(sessionId) ? lateEdge.filter((peerId) => peerId !== sessionId) : [];
    return createLayoutMesh({
        snapshot: createOriginSnapshot([...sessionIds], sessionIds.length - 1),
        initialTree: before.tree,
        sessionIds,
        openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, trees).filter((peerId) => !toLate(sessionId).includes(peerId)),
        openingEdgePeerIds: toLate,
        copyBudget: 2_000
    });
}

/** Counts, per sender and receiver, the needs already handed over. */
const carriedNeedCounts = new Map<string, number>();

async function carryRouteNeeds(mesh: LayoutMesh): Promise<number> {
    let carried = 0;
    for (let moved = true; moved;) {
        moved = false;
        for (const [fromPeerId, peer] of mesh.peers) {
            for (const toPeerId of mesh.edges.get(fromPeerId)!) {
                const key = `${fromPeerId}>${toPeerId}`;
                const needs = peer.getSentRouteNeeds(toPeerId);
                const fresh = needs.slice(carriedNeedCounts.get(key) ?? 0);
                carriedNeedCounts.set(key, needs.length);
                for (const need of fresh) {
                    await mesh.peers.get(toPeerId)?.receiveRouteNeed(need, fromPeerId);
                    carried += 1;
                    moved = true;
                }
            }
        }
    }
    return carried;
}

interface RunInput {
    readonly durationMs: number;
    /** From the start of the run; absent, the late connection stays closed. */
    readonly openEdge?: Readonly<{ edge: readonly [string, string]; atMs: number; }>;
}

interface RunResult {
    /** The most updates in a row that `d` did not get. */
    readonly longestGap: number;
    readonly needCount: number;
    readonly copiesPerUpdate: readonly number[];
}

/** `a` sends its position every 2 s, and nobody asks for a lost one again. */
async function runUpdates(mesh: LayoutMesh, input: RunInput): Promise<RunResult> {
    const copiesPerUpdate: number[] = [];
    let needCount = 0;
    let gap = 0;
    let longestGap = 0;
    const startedAtMs = Date.now();
    let pendingOpening = input.openEdge;
    while (Date.now() < startedAtMs + input.durationMs) {
        if (pendingOpening !== undefined && Date.now() >= startedAtMs + pendingOpening.atMs) {
            await openMeshEdge(mesh, ...pendingOpening.edge);
            pendingOpening = undefined;
        }
        const update = createUpdate();
        await enqueueAndDrain(mesh.origin.manager, update);
        const copies = await exchangeUntilQuiet(mesh);
        copiesPerUpdate.push(copies.filter((copy) => copy.message.id.msgId === update.id.msgId).length);
        gap = mesh.peers.get('d')!.delivered.some((message) => message.id.msgId === update.id.msgId) ? 0 : gap + 1;
        longestGap = Math.max(longestGap, gap);
        needCount += await carryRouteNeeds(mesh);
        await vi.advanceTimersByTimeAsync(STEP_MS);
        needCount += await carryRouteNeeds(mesh);
    }
    return { longestGap, needCount, copiesPerUpdate };
}

let updateNumber = 0;

function createUpdate(): ALMessage {
    updateNumber += 1;
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'position', resourceId: `position-${updateNumber}`, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'position.frame.v1',
        resource: { updateNumber },
        options: {
            reliability: 'best-effort',
            ack: 'none',
            ttlMs: 30_000,
            qos: { durability: { algo: 'volatile' }, supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'track' } } }
        }
    });
}

function acceptLayout(mesh: LayoutMesh, layout: RoomLayout): void {
    for (const sessionId of mesh.edges.keys()) {
        acceptMeshLayout(mesh, sessionId, layout);
        mesh.peers.get(sessionId)?.observeRouteNeeds();
    }
}

/** The room names `layout`, which has not arrived at `sessionId`. */
function nameLayout(mesh: LayoutMesh, sessionId: string, layout: RoomLayout): void {
    mesh.peers.get(sessionId)!.acceptSnapshotBeforeLayout(toAcceptedLayout(mesh.snapshot, layout, sessionId).snapshot);
    mesh.peers.get(sessionId)!.observeRouteNeeds();
}

const NEED: RtcRouteNeed = toRtcRouteNeed(ORIGIN_ROOM, 5_000);

describe('a new layout with a connection that opens late', () => {
    useFakeClock();
    beforeEach(() => carriedNeedCounts.clear());

    it.each([
        { name: 'beside the page it serves', late: NEAR },
        { name: 'far from the page that served the route before', late: FAR }
    ])('$name, loses no update, though it opens after the overlap has ended', async ({ late }) => {
        const mesh = createMesh(late);
        acceptLayout(mesh, late.after);
        await vi.advanceTimersByTimeAsync(BEFORE_FORWARDING_ENDS_MS);

        const { longestGap } = await runUpdates(mesh, { durationMs: 14_000, openEdge: { edge: late.lateEdge, atMs: 11_000 } });

        expect(longestGap).toBe(0);
    });

    it('ends the route before soon after the connection opened', async () => {
        const mesh = createMesh(FAR);
        acceptLayout(mesh, FAR.after);
        await vi.advanceTimersByTimeAsync(BEFORE_FORWARDING_ENDS_MS);
        await runUpdates(mesh, { durationMs: 8_000, openEdge: { edge: FAR.lateEdge, atMs: 3_000 } });
        await vi.advanceTimersByTimeAsync(3_000);

        const { copiesPerUpdate, needCount } = await runUpdates(mesh, { durationMs: STEP_MS });

        expect(needCount).toBe(0);
        expect(copiesPerUpdate).toEqual([FAR_IDS.length - 1]);
    });

    it('asks nobody when the connection opens within 3 s', async () => {
        const mesh = createMesh(FAR);
        acceptLayout(mesh, FAR.after);
        await vi.advanceTimersByTimeAsync(3_000);
        await openMeshEdge(mesh, ...FAR.lateEdge);

        const { longestGap, needCount } = await runUpdates(mesh, { durationMs: OVERLAP_MS });

        expect({ longestGap, needCount }).toEqual({ longestGap: 0, needCount: 0 });
    });
});

describe('a new layout that does not arrive at a page', () => {
    useFakeClock();
    beforeEach(() => carriedNeedCounts.clear());

    it('leaves that page and those behind it on the route before, for as long as it takes', async () => {
        const mesh = createMesh(NEAR);
        const others = NEAR_IDS.filter((sessionId) => sessionId !== 'd');
        for (const sessionId of others) {
            acceptMeshLayout(mesh, sessionId, NEAR_AFTER);
            mesh.peers.get(sessionId)?.observeRouteNeeds();
        }
        nameLayout(mesh, 'd', NEAR_AFTER);
        await vi.advanceTimersByTimeAsync(BEFORE_FORWARDING_ENDS_MS);

        const { longestGap } = await runUpdates(mesh, { durationMs: 14_000 });

        expect(longestGap).toBe(0);
    });
});

describe('a page that is asked for the route before', () => {
    useFakeClock();

    it('passes the need on once, not back, and not an echo of it', async () => {
        const mesh = createMesh(FAR);
        acceptLayout(mesh, FAR.after);
        const r = mesh.peers.get('r')!;

        await r.receiveRouteNeed(NEED, 'g');
        await r.receiveRouteNeed(NEED, 'b');

        expect(r.getSentRouteNeeds('g')).toEqual([]);
        expect(r.getSentRouteNeeds('b')).toEqual([{ ...NEED, neededForMs: 4_900 }]);
        expect(r.getSentRouteNeeds('c')).toEqual([{ ...NEED, neededForMs: 4_900 }]);
    });

    it.each([
        { name: 'from a page that was no neighbour there', need: NEED, fromPeerId: 'c' },
        { name: 'of another room', need: { ...NEED, groupId: 'other' }, fromPeerId: 'r' },
        { name: 'of no time', need: { ...NEED, neededForMs: 0 }, fromPeerId: 'r' }
    ])('ignores a need $name', async ({ need, fromPeerId }) => {
        const mesh = createLayoutMesh({
            snapshot: createOriginSnapshot(FAR_IDS, FAR_IDS.length - 1),
            initialTree: FAR_BEFORE.tree,
            sessionIds: FAR_IDS,
            openEdgePeerIds: (sessionId) => FAR_IDS.filter((peerId) => peerId !== sessionId),
            copyBudget: 100
        });
        acceptLayout(mesh, FAR.after);
        const g = mesh.peers.get('g')!;

        await g.receiveRouteNeed(need, fromPeerId);

        expect(FAR_IDS.filter((peerId) => peerId !== 'g').flatMap((peerId) => g.getSentRouteNeeds(peerId))).toEqual([]);
    });

    it('ignores a need once the route before has ended for good', async () => {
        const mesh = createMesh(FAR);
        acceptLayout(mesh, FAR.after);
        await vi.advanceTimersByTimeAsync(3_000);
        await openMeshEdge(mesh, ...FAR.lateEdge);
        await vi.advanceTimersByTimeAsync(OVERLAP_MS);
        const r = mesh.peers.get('r')!;

        await r.receiveRouteNeed(NEED, 'g');

        expect(r.getSentRouteNeeds('b')).toEqual([]);
    });
});
