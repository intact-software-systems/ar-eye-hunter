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
/** Every page of the simulated room is a whole receive pipeline, so a run takes seconds of real time. */
const SIMULATED_ROOM_TIMEOUT_MS = 30_000;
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

async function carryRouteNeeds(mesh: LayoutMesh, deafPeerIds: readonly string[]): Promise<number> {
    let carried = 0;
    for (let moved = true; moved;) {
        moved = false;
        for (const [fromPeerId, peer] of mesh.peers) {
            for (const toPeerId of mesh.edges.get(fromPeerId)!) {
                const key = `${fromPeerId}>${toPeerId}`;
                const needs = peer.getSentRouteNeeds(toPeerId);
                const fresh = needs.slice(carriedNeedCounts.get(key) ?? 0);
                carriedNeedCounts.set(key, needs.length);
                for (const need of deafPeerIds.includes(toPeerId) ? [] : fresh) {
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
    /** Pages of a version that does not know the need. */
    readonly deafPeerIds?: readonly string[];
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
        needCount += await carryRouteNeeds(mesh, input.deafPeerIds ?? []);
        await vi.advanceTimersByTimeAsync(STEP_MS);
        needCount += await carryRouteNeeds(mesh, input.deafPeerIds ?? []);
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

const NEED: RtcRouteNeed = toRtcRouteNeed(ORIGIN_ROOM, { layoutVersion: 1, neededForMs: 5_000 });

describe('a new layout with a connection that opens late', { timeout: SIMULATED_ROOM_TIMEOUT_MS }, () => {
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

    it('loses no more than without any request where the page that served the route does not know the request', async () => {
        const readLongestGap = async (deafPeerIds: readonly string[]) => {
            carriedNeedCounts.clear();
            const mesh = createMesh(NEAR);
            acceptLayout(mesh, NEAR.after);
            return (await runUpdates(mesh, { durationMs: 24_000, deafPeerIds, openEdge: { edge: NEAR.lateEdge, atMs: 16_000 } }))
                .longestGap;
        };

        const withoutRequests = await readLongestGap(NEAR_IDS);

        expect(withoutRequests).toBeGreaterThan(0);
        expect(await readLongestGap(['b'])).toBe(withoutRequests);
        expect(await readLongestGap([])).toBe(0);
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

/** The plan after `NEAR_AFTER`: `d` hangs below `e`, `e` below `b`, and that connection opens late too. */
const NEAR_THIRD: RoomLayout = { version: 3, tree: { a: ['b', 'c'], b: ['a', 'e'], c: ['a'], d: ['e'], e: ['b', 'd'] } };
/** The server plans anew for a connection still closed after 10 s. */
const PLANNED_AGAIN_AFTER_MS = 12_000;

describe('a layout that changes again before the one before it worked', { timeout: SIMULATED_ROOM_TIMEOUT_MS }, () => {
    useFakeClock();
    beforeEach(() => carriedNeedCounts.clear());

    function createTwiceChangedMesh(): LayoutMesh {
        const trees = [NEAR_BEFORE.tree, NEAR_AFTER.tree, NEAR_THIRD.tree];
        const late: Readonly<Record<string, readonly string[]>> = { c: ['d'], d: ['c'], e: ['b'], b: ['e'] };
        return createLayoutMesh({
            snapshot: createOriginSnapshot(NEAR_IDS, NEAR_IDS.length - 1),
            initialTree: NEAR_BEFORE.tree,
            sessionIds: NEAR_IDS,
            openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, trees).filter((peerId) => !late[sessionId]?.includes(peerId)),
            openingEdgePeerIds: (sessionId) => late[sessionId] ?? [],
            copyBudget: 4_000
        });
    }

    it('leaves every page on the last route that worked there', async () => {
        const mesh = createTwiceChangedMesh();
        acceptLayout(mesh, NEAR_AFTER);
        await runUpdates(mesh, { durationMs: PLANNED_AGAIN_AFTER_MS });
        acceptLayout(mesh, NEAR_THIRD);
        const { longestGap } = await runUpdates(mesh, { durationMs: 20_000 });

        expect(longestGap).toBe(0);
    });

    it('serves a page that missed the change before', async () => {
        const mesh = createMesh(NEAR);
        for (const sessionId of NEAR_IDS.filter((peerId) => peerId !== 'd')) {
            acceptMeshLayout(mesh, sessionId, NEAR_AFTER);
            acceptMeshLayout(mesh, sessionId, NEAR_THIRD);
            mesh.peers.get(sessionId)?.observeRouteNeeds();
        }
        nameLayout(mesh, 'd', NEAR_THIRD);

        const { longestGap } = await runUpdates(mesh, { durationMs: 20_000 });

        expect(longestGap).toBe(0);
    });

    it('asks for the last route that worked past a change that left the page no neighbour', async () => {
        const toTree = (dNeighbor: string, trees: RoomLayout['tree']): RoomLayout['tree'] => ({ a: ['b', 'c'], ...trees, d: [dNeighbor] });
        const first = toTree('b', { b: ['a', 'd'], c: ['a'] });
        const left: RoomLayout = { version: 2, tree: toTree('gone', { b: ['a'], c: ['a'] }) };
        const last: RoomLayout = { version: 3, tree: toTree('c', { b: ['a'], c: ['a', 'd'] }) };
        const mesh = createMesh({ sessionIds: ['a', 'b', 'c', 'd'], before: { version: 1, tree: first }, after: last, lateEdge: ['c', 'd'] });
        acceptLayout(mesh, left);
        acceptLayout(mesh, last);

        const { longestGap } = await runUpdates(mesh, { durationMs: 20_000 });

        expect(longestGap).toBe(0);
    });

    it('keeps the route when the server states the new layout again', async () => {
        const mesh = createMesh(NEAR);
        acceptLayout(mesh, NEAR_AFTER);
        await runUpdates(mesh, { durationMs: OVERLAP_MS + STEP_MS });
        acceptLayout(mesh, { ...NEAR_AFTER, groupRevision: 2 });

        const { longestGap } = await runUpdates(mesh, { durationMs: 8_000 });

        expect(longestGap).toBe(0);
    });
});

describe('a new layout that does not arrive at a page', { timeout: SIMULATED_ROOM_TIMEOUT_MS }, () => {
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

    it('stops serving the route within 5 s of the last need, as after the asking page has gone', async () => {
        const mesh = createMesh(FAR);
        acceptLayout(mesh, FAR.after);
        await vi.advanceTimersByTimeAsync(7_000);
        await mesh.peers.get('g')!.receiveRouteNeed(NEED, 'f');
        const isServedToF = async () => {
            const update = createUpdate();
            await enqueueAndDrain(mesh.origin.manager, update);
            return (await exchangeUntilQuiet(mesh)).some((copy) =>
                copy.fromPeerId === 'g' && copy.toPeerId === 'f' && copy.message.id.msgId === update.id.msgId
            );
        };

        await vi.advanceTimersByTimeAsync(4_000);
        const afterFourSeconds = await isServedToF();
        await vi.advanceTimersByTimeAsync(1_000);

        expect({ afterFourSeconds, afterFiveSeconds: await isServedToF() })
            .toEqual({ afterFourSeconds: true, afterFiveSeconds: false });
    });

    it('keeps the replaced route where the new one has the same number, as in a room planned anew', async () => {
        const mesh = createMesh(FAR);
        acceptLayout(mesh, { version: 1, groupRevision: 2, tree: FAR_AFTER.tree });

        await mesh.peers.get('b')!.receiveRouteNeed(NEED, 'd');

        expect(mesh.peers.get('b')!.getSentRouteNeeds('r')).toEqual([{ ...NEED, neededForMs: 4_900 }]);
    });

    it('keeps it also where the page that needs it is a neighbour in both', async () => {
        const mesh = createMesh(FAR);
        const b = mesh.peers.get('b')!;
        acceptLayout(mesh, { version: 1, groupRevision: 2, tree: { ...FAR_AFTER.tree, b: ['d'], r: ['a', 'c', 'g'] } });

        await b.receiveRouteNeed(NEED, 'd');
        await vi.advanceTimersByTimeAsync(4_000);
        await b.receiveRouteNeed(NEED, 'd');

        expect(b.getSentRouteNeeds('r')).toHaveLength(2);
    });

    it('does not pass on a need that ends on the way', async () => {
        const mesh = createMesh(FAR);
        acceptLayout(mesh, FAR_AFTER);

        await mesh.peers.get('b')!.receiveRouteNeed({ ...NEED, neededForMs: 100 }, 'd');

        expect(mesh.peers.get('b')!.getSentRouteNeeds('r')).toEqual([]);
    });

    it('neither asks nor keeps a route where the overlap is switched off', async () => {
        const { sessionIds, before, after } = FAR;
        const mesh = createLayoutMesh({
            snapshot: createOriginSnapshot(sessionIds, sessionIds.length - 1),
            initialTree: before.tree,
            sessionIds,
            openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, [before.tree, after.tree]),
            copyBudget: 100,
            replacedLayoutOverlapMs: 0
        });
        const d = mesh.peers.get('d')!;
        nameLayout(mesh, 'd', after);

        await vi.advanceTimersByTimeAsync(10_000);
        await d.receiveRouteNeed(NEED, 'b');

        expect(d.getSentRouteNeeds('b')).toEqual([]);
    });

    it('sends its own updates over the route for as long, when it is their author', async () => {
        const mesh = createMesh(NEAR);
        acceptMeshLayout(mesh, 'a', { version: 2, tree: { ...NEAR_AFTER.tree, a: ['b'] } });
        const readCopiesToC = async () => {
            const update = createUpdate();
            await enqueueAndDrain(mesh.origin.manager, update);
            return mesh.origin.channels['c']!.sent.filter((copy) => copy.id.msgId === update.id.msgId).length;
        };
        await vi.advanceTimersByTimeAsync(7_000);
        mesh.origin.keepReplacedLayout(5_000);

        await vi.advanceTimersByTimeAsync(4_000);
        const whileNeeded = await readCopiesToC();
        await vi.advanceTimersByTimeAsync(1_500);

        expect({ whileNeeded, afterwards: await readCopiesToC() }).toEqual({ whileNeeded: 1, afterwards: 0 });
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
