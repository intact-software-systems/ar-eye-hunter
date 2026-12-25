import { describe, expect, it, vi } from 'vitest';

import {
    acceptMeshLayout,
    createLayoutMesh,
    exchangeOver,
    openMeshEdge,
    readCopyCountTo,
    toOpenEdgePeerIds,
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
 * The channel opens before the frame expires; every session has applied every layout.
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

const PROMOTION_STEP_MS = 1_000;
const LINK_OPENS_AFTER_MS = 2_000;
const SETTLE_MS = 45_000;
const OPENING_EDGE_PEER_IDS: Readonly<Record<string, readonly string[]>> = { c: ['d'], d: ['c', 'g'], g: ['d'] };

interface LateLinkCase {
    readonly layouts: readonly RoomLayout[];
    /** The parent of `d` in the last layout, whose channel to `d` opens late. */
    readonly parentPeerId: string;
}

/** One frame, sent as the last layout is applied: the copies `d` receives, and those it hands to its app. */
async function readChildCopies(input: LateLinkCase): Promise<{ readonly received: number; readonly delivered: number; }> {
    const mesh = createLayoutMesh({
        snapshot: createOriginSnapshot(SESSION_IDS, 4),
        initialTree: L1.tree,
        sessionIds: SESSION_IDS,
        openEdgePeerIds: (sessionId) =>
            toOpenEdgePeerIds(sessionId, [L1, ...input.layouts].map((layout) => layout.tree))
                .filter((peerId) => !OPENING_EDGE_PEER_IDS[sessionId]?.includes(peerId)),
        openingEdgePeerIds: (sessionId) => OPENING_EDGE_PEER_IDS[sessionId] ?? [],
        copyBudget: 200
    });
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

describe('a receiver whose new parent\'s channel to it opens after the parent took the frame', () => {
    useFakeClock();

    it('gets the frame once after one layout change, served by its old parent too', async () => {
        expect(await readChildCopies({ layouts: [L2], parentPeerId: 'c' })).toEqual({ received: 2, delivered: 1 });
    });

    it('gets the frame once from its new parent after a second change that leaves it where it is', async () => {
        expect(await readChildCopies({ layouts: [L2, L3_KEEPS_D], parentPeerId: 'c' })).toEqual({ received: 1, delivered: 1 });
    });

    it('gets the frame once from its newest parent after a second change that moves it again', async () => {
        expect(await readChildCopies({ layouts: [L2, L3_MOVES_D], parentPeerId: 'g' })).toEqual({ received: 1, delivered: 1 });
    });
});
