import { describe, expect, it, vi } from 'vitest';

import { toTestALIdOfSender } from '../to-test-al-id-of-sender.ts';
import {
    acceptMeshLayout,
    createLayoutMesh,
    exchangeOver,
    openMeshEdge,
    readCopyCountTo,
    toAcceptedLayout,
    toOpenEdgePeerIds,
    type LayoutMesh,
    type RoomLayout
} from './rtc-layout-mesh-fixture.ts';
import {
    createOriginFrame,
    createOriginSnapshot,
    enqueueAndDrain,
    readCopies,
    useFakeClock
} from './rtc-origin-overlay-fixture.ts';

/**
 * A re-plan gives the receiver `d` a new parent whose channel to `d` is still opening when the parent takes a frame.
 * The channel opens before the frame expires, or never; every session has applied every layout, or all but the sender have.
 */

const SESSION_IDS = ['a', 'b', 'c', 'd', 'g'];

/** `d` below `b`, over an open channel. */
const L1: RoomLayout = { version: 1, tree: { a: ['b', 'c', 'g'], b: ['a', 'd'], c: ['a'], g: ['a'], d: ['b'] } };
/** `d` below `c`, whose channel to `d` is still opening. */
const L2: RoomLayout = { version: 2, tree: { a: ['b', 'c', 'g'], b: ['a'], c: ['a', 'd'], g: ['a'], d: ['c'] } };
/** `d` stays below `c`: the second change moves `g` only. */
const L3_KEEPS_D: RoomLayout = { version: 3, tree: { a: ['b', 'c'], b: ['a', 'g'], c: ['a', 'd'], g: ['b'], d: ['c'] } };
/** The second change gives `d` a third parent, `g`, whose channel to `d` is still opening too. */
const L3_MOVES_D: RoomLayout = { version: 3, tree: { a: ['b', 'c', 'g'], b: ['a'], c: ['a'], g: ['a', 'd'], d: ['g'] } };

/** L2 again after the room's revision moved: the same number and edges under a newer stamp. */
const L2_RESTATED: RoomLayout = { ...L2, groupRevision: 2 };

const PROMOTION_STEP_MS = 1_000;
/** How long the last layout takes to reach a session after its room named it. */
const LAYOUT_GAP_MS = 500;
const LINK_OPENS_AFTER_MS = 2_000;
const SETTLE_MS = 45_000;
const OPENING_EDGE_PEER_IDS: Readonly<Record<string, readonly string[]>> = { c: ['d'], d: ['c', 'g'], g: ['d'] };

interface LateLinkCase {
    readonly layouts: readonly RoomLayout[];
    /** The parent of `d` in the last layout, whose channel to `d` opens late. */
    readonly parentPeerId: string;
}

/** The copies `d` receives, and those it hands to its app. */
interface ChildCopies {
    readonly received: number;
    readonly delivered: number;
}

/** The sessions on the first layout, every edge of every layout open but the opening ones. */
function createLateLinkMesh(layouts: readonly RoomLayout[], openingEdgePeerIds: Readonly<Record<string, readonly string[]>>): LayoutMesh {
    const trees = layouts.map((layout) => layout.tree);
    return createLayoutMesh({
        snapshot: createOriginSnapshot(SESSION_IDS, 4),
        initialTree: trees[0],
        sessionIds: SESSION_IDS,
        openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, trees).filter((peerId) => !openingEdgePeerIds[sessionId]?.includes(peerId)),
        openingEdgePeerIds: (sessionId) => openingEdgePeerIds[sessionId] ?? [],
        copyBudget: 200
    });
}

/** One frame, sent as the last layout is applied. */
async function readChildCopies(input: LateLinkCase): Promise<ChildCopies> {
    const mesh = createLateLinkMesh([L1, ...input.layouts], OPENING_EDGE_PEER_IDS);
    for (const layout of input.layouts) {
        await vi.advanceTimersByTimeAsync(PROMOTION_STEP_MS);
        for (const sessionId of SESSION_IDS) {
            acceptMeshLayout(mesh, sessionId, layout);
        }
    }
    const frame = createOriginFrame('best-effort', 'late-link');
    await enqueueAndDrain(mesh.origin.manager, frame);
    const carried = [...await exchangeOver(mesh, LINK_OPENS_AFTER_MS)];
    await openMeshEdge(mesh, input.parentPeerId, 'd');
    carried.push(...await exchangeOver(mesh, SETTLE_MS));
    return { received: readCopyCountTo(carried, 'd', [frame]), delivered: readCopies(mesh.peers.get('d')!.delivered, frame) };
}

/** The sender `b` hangs its three neighbours; `d` is below `g`, over an open channel. */
const B1: RoomLayout = { version: 1, tree: { a: ['b'], b: ['a', 'c', 'g'], c: ['b'], g: ['b', 'd'], d: ['g'] } };
/** `d` below `c`, whose channel to `d` is still opening. */
const B2: RoomLayout = { version: 2, tree: { a: ['b'], b: ['a', 'c', 'g'], c: ['b', 'd'], g: ['b'], d: ['c'] } };
/** `d` stays below `c`: the second change moves `a` only. */
const B3: RoomLayout = { version: 3, tree: { a: ['c'], b: ['c', 'g'], c: ['a', 'b', 'd'], g: ['b'], d: ['c'] } };

/** One frame of `b`, sent while the last layout, which its room names, has not reached `b`: the copies as above. */
async function readChildCopiesBetweenLayouts(layouts: readonly RoomLayout[]): Promise<ChildCopies> {
    const mesh = createLateLinkMesh([B1, ...layouts], { c: ['d'], d: ['c'] });
    for (const layout of layouts) {
        await vi.advanceTimersByTimeAsync(LAYOUT_GAP_MS);
        for (const sessionId of SESSION_IDS.filter((id) => id !== 'b')) {
            acceptMeshLayout(mesh, sessionId, layout);
        }
        mesh.peers.get('b')!.acceptSnapshotBeforeLayout(toAcceptedLayout(mesh.snapshot, layout, 'b').snapshot);
    }
    const originFrame = createOriginFrame('best-effort', 'between-layouts');
    const frame = { ...originFrame, id: toTestALIdOfSender(originFrame.id, 'b') };
    await mesh.peers.get('b')!.enqueue(frame);
    const carried = [...await exchangeOver(mesh, LAYOUT_GAP_MS)];
    acceptMeshLayout(mesh, 'b', layouts.at(-1)!);
    carried.push(...await exchangeOver(mesh, LINK_OPENS_AFTER_MS));
    await openMeshEdge(mesh, 'c', 'd');
    carried.push(...await exchangeOver(mesh, SETTLE_MS));
    return { received: readCopyCountTo(carried, 'd', [frame]), delivered: readCopies(mesh.peers.get('d')!.delivered, frame) };
}

/** `d` below `c`, over an open channel; then directly below the sender `b`, whose channel to `d` is still opening. */
const OWN1: RoomLayout = { version: 1, tree: { a: ['b'], b: ['a', 'c'], c: ['b', 'd', 'g'], g: ['c'], d: ['c'] } };
const OWN2: RoomLayout = { version: 2, tree: { a: ['b'], b: ['a', 'c', 'd'], c: ['b', 'g'], g: ['c'], d: ['b'] } };
const OWN2_RESTATED: RoomLayout = { ...OWN2, groupRevision: 2 };

/** One frame of `senderPeerId` after the layouts, over a channel from `d`'s new parent that never opens. */
async function readChildCopiesOverClosedLink(senderPeerId: 'a' | 'b', layouts: readonly RoomLayout[]): Promise<ChildCopies> {
    const mesh = createLateLinkMesh(layouts, senderPeerId === 'a' ? OPENING_EDGE_PEER_IDS : { b: ['d'], d: ['b'] });
    for (const layout of layouts.slice(1)) {
        await vi.advanceTimersByTimeAsync(PROMOTION_STEP_MS);
        for (const sessionId of SESSION_IDS) {
            acceptMeshLayout(mesh, sessionId, layout);
        }
    }
    const originFrame = createOriginFrame('best-effort', 'closed-link');
    const frame = { ...originFrame, id: toTestALIdOfSender(originFrame.id, senderPeerId) };
    if (senderPeerId === 'a') {
        await enqueueAndDrain(mesh.origin.manager, frame);
    }
    else {
        await mesh.peers.get(senderPeerId)!.enqueue(frame);
    }
    const carried = await exchangeOver(mesh, SETTLE_MS);
    return { received: readCopyCountTo(carried, 'd', [frame]), delivered: readCopies(mesh.peers.get('d')!.delivered, frame) };
}

describe('a receiver whose new parent\'s channel to it opens after the parent took the frame', () => {
    useFakeClock();

    it('gets the frame once after one layout change, served by its old parent too', async () => {
        expect(await readChildCopies({ layouts: [L2], parentPeerId: 'c' })).toEqual({ received: 2, delivered: 1 });
    });

    it('gets the frame once at its app after a second change that leaves it where it is', async () => {
        expect(await readChildCopies({ layouts: [L2, L3_KEEPS_D], parentPeerId: 'c' })).toEqual({ received: 2, delivered: 1 });
    });

    it('gets the frame once at its app after a second change that moves it again', async () => {
        expect(await readChildCopies({ layouts: [L2, L3_MOVES_D], parentPeerId: 'g' })).toEqual({ received: 2, delivered: 1 });
    });

    it('gets the frame its sender sent over the replaced layout, before the new one reached it, once at its app', async () => {
        expect(await readChildCopiesBetweenLayouts([B2])).toEqual({ received: 2, delivered: 1 });
    });

    it('gets such a frame once at its app after a second change that leaves it where it is', async () => {
        expect(await readChildCopiesBetweenLayouts([B2, B3])).toEqual({ received: 2, delivered: 1 });
    });
});

describe('a receiver whose new parent\'s channel to it never opens', () => {
    useFakeClock();

    it.each([
        { sent: 'relayed', senderPeerId: 'a' as const, layouts: [L1, L2] },
        { sent: 'relayed, the layout restated', senderPeerId: 'a' as const, layouts: [L1, L2, L2_RESTATED] },
        { sent: 'the parent\'s own', senderPeerId: 'b' as const, layouts: [OWN1, OWN2] },
        { sent: 'the parent\'s own, the layout restated', senderPeerId: 'b' as const, layouts: [OWN1, OWN2, OWN2_RESTATED] }
    ])('gets the frame over the replaced layout: $sent', async ({ senderPeerId, layouts }) => {
        expect(await readChildCopiesOverClosedLink(senderPeerId, layouts)).toEqual({ received: 1, delivered: 1 });
    });
});
