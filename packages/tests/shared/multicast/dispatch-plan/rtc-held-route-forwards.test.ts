import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';

import { ROOM_PUBLICATION_CRYPTO } from '../../signature/publication-crypto-fixtures.ts';
import { toAcceptedLayout, type SessionNextHops } from '../rtc-layout-mesh-fixture.ts';
import {
    createOriginOverlay,
    createOriginSnapshot,
    ORIGIN_ROOM,
    readCopies,
    toOriginFrozenTargets,
    toOriginSnapshotAfterLeave,
    useFakeClock
} from '../rtc-origin-overlay-fixture.ts';
import { signPublication } from '../rtc-publication-proof-fixtures.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture } from '../rtc-relay-overlay-fixture.ts';

/**
 * The relay `b` passes a frame of `a` on over the layout it holds while its room names another. Once the named one is
 * there the copy is judged again, and is owed only to the sessions that layout hangs below `b` (D1439).
 */

const SESSION_IDS = ['a', 'b', 'c', 'd', 'e'];
/** `d` and `e` hang below `c`. */
const HELD: SessionNextHops = { a: ['b'], b: ['a', 'c'], c: ['b', 'd', 'e'], d: ['c'], e: ['c'] };
const WITH_D: SessionNextHops = { a: ['b'], b: ['a', 'c', 'd'], c: ['b', 'e'], d: ['b'], e: ['c'] };
const WITH_D_AND_E: SessionNextHops = { a: ['b'], b: ['a', 'c', 'd', 'e'], c: ['b'], d: ['b'], e: ['b'] };
const FRAME_TTL_MS = 5_000;
const SNAPSHOT = createOriginSnapshot(SESSION_IDS, 4);

interface FrameKind {
    readonly durability: 'volatile' | 'local-outbox';
    readonly ack: 'none' | 'receiver';
}

/** The copy `a` hands its child `b`. */
async function createFrame({ durability, ack }: FrameKind = { durability: 'volatile', ack: 'none' }): Promise<ALMessage> {
    const frame = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'position', resourceId: 'frame', contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'position.frame.v1',
        resource: { x: 1 },
        options: { reliability: 'at-least-once', ack, ttlMs: FRAME_TTL_MS, qos: { durability: { algo: durability } } }
    });
    const signed = await signPublication(ROOM_PUBLICATION_CRYPTO, {
        ...frame,
        targets: { ...toOriginFrozenTargets(SESSION_IDS.filter((id) => id !== 'a'), 4), groupRef: ORIGIN_ROOM },
        constraints: { ...frame.constraints, expiresAtMs: frame.id.ts + FRAME_TTL_MS }
    });
    return { ...signed, forwarding: { ...signed.forwarding, nextHopPeerIds: ['b'] } };
}

function createRelay(openingPeerIds: readonly string[] = []): RtcRelayOverlayFixture {
    return createRtcRelayOverlayFixture({
        selfPeerId: 'b',
        snapshot: SNAPSHOT,
        neighbourPeerIds: ['a', 'c', 'd', 'e'],
        openingPeerIds,
        initialOverlay: createOriginOverlay(HELD.b ?? [], HELD),
        overlayIds: [toScopedOverlayId(ORIGIN_ROOM)]
    });
}

function nameLayout(relay: RtcRelayOverlayFixture, tree: SessionNextHops, version: number): void {
    relay.acceptSnapshotBeforeLayout(toAcceptedLayout(SNAPSHOT, { tree, version }, 'b').snapshot);
}

/** The layout arrives, and the parent's copy is judged again as the page does with each frame it kept for the layout. */
async function receiveLayout(
    relay: RtcRelayOverlayFixture,
    frame: ALMessage,
    layout: { readonly tree: SessionNextHops; readonly version: number; }
): Promise<void> {
    relay.acceptOverlay(toAcceptedLayout(SNAPSHOT, layout, 'b').overlay);
    await relay.receive(frame, 'a');
}

async function readCopiesPerChild(relay: RtcRelayOverlayFixture, frame: ALMessage): Promise<Readonly<Record<'c' | 'd' | 'e', number>>> {
    const [c, d, e] = await Promise.all(['c', 'd', 'e'].map(async (peerId) => readCopies(await relay.readSent(peerId), frame)));
    return { c: c!, d: d!, e: e! };
}

describe('a frame a relay passed on over the layout it held', () => {
    useFakeClock();

    it.each<FrameKind>([
        { durability: 'volatile', ack: 'none' },
        { durability: 'volatile', ack: 'receiver' },
        { durability: 'local-outbox', ack: 'none' },
        { durability: 'local-outbox', ack: 'receiver' }
    ])('reaches the child the named layout adds, and no child twice ($durability, ack $ack)', async (kind) => {
        const relay = createRelay();
        const frame = await createFrame(kind);
        nameLayout(relay, WITH_D, 2);

        await relay.receive(frame, 'a');
        const overHeldLayout = await readCopiesPerChild(relay, frame);
        await receiveLayout(relay, frame, { tree: WITH_D, version: 2 });

        expect(overHeldLayout).toEqual({ c: 1, d: 0, e: 0 });
        expect(await readCopiesPerChild(relay, frame)).toEqual({ c: 1, d: 1, e: 0 });
        expect(relay.delivered).toHaveLength(1);
    });

    it('reaches the added child once its channel opens after the layout arrived', async () => {
        const relay = createRelay(['d']);
        const frame = await createFrame();
        nameLayout(relay, WITH_D, 2);
        await relay.receive(frame, 'a');
        await receiveLayout(relay, frame, { tree: WITH_D, version: 2 });
        expect(await readCopiesPerChild(relay, frame)).toEqual({ c: 1, d: 0, e: 0 });

        await relay.openEdge('d');
        await vi.advanceTimersByTimeAsync(500);

        expect(await readCopiesPerChild(relay, frame)).toEqual({ c: 1, d: 1, e: 0 });
    });

    it('reaches the added child not at all once the frame expired', async () => {
        const relay = createRelay();
        const frame = await createFrame();
        nameLayout(relay, WITH_D, 2);
        await relay.receive(frame, 'a');

        await vi.advanceTimersByTimeAsync(FRAME_TTL_MS);
        await receiveLayout(relay, frame, { tree: WITH_D, version: 2 });
        await relay.forwardRetriedCopy({ msg: frame, fromPeerId: 'a', toPeerIds: ['c', 'd'], attemptIdentity: 'after-expiry' });

        expect(await readCopiesPerChild(relay, frame)).toEqual({ c: 1, d: 0, e: 0 });
    });

    it('goes to no added child that left the room before the layout arrived', async () => {
        const relay = createRelay();
        const frame = await createFrame();
        nameLayout(relay, WITH_D, 2);
        await relay.receive(frame, 'a');

        relay.acceptSnapshot(toOriginSnapshotAfterLeave(toAcceptedLayout(SNAPSHOT, { tree: WITH_D, version: 2 }, 'b').snapshot, 'd'));
        await receiveLayout(relay, frame, { tree: WITH_D, version: 2 });

        expect(await readCopiesPerChild(relay, frame)).toEqual({ c: 1, d: 0, e: 0 });
    });

    it('reaches the children of the second layout the room names when the first never arrives', async () => {
        const relay = createRelay();
        const frame = await createFrame();
        nameLayout(relay, WITH_D, 2);
        await relay.receive(frame, 'a');
        nameLayout(relay, WITH_D_AND_E, 3);

        await receiveLayout(relay, frame, { tree: WITH_D_AND_E, version: 3 });

        expect(await readCopiesPerChild(relay, frame)).toEqual({ c: 1, d: 1, e: 1 });
    });

    it('reaches each child once when the first named layout is held in its turn while the room names a second', async () => {
        const relay = createRelay();
        const frame = await createFrame();
        nameLayout(relay, WITH_D, 2);
        await relay.receive(frame, 'a');
        relay.acceptOverlay(toAcceptedLayout(SNAPSHOT, { tree: WITH_D, version: 2 }, 'b').overlay);
        nameLayout(relay, WITH_D_AND_E, 3);

        await relay.receive(frame, 'a');
        const overFirst = await readCopiesPerChild(relay, frame);
        await receiveLayout(relay, frame, { tree: WITH_D_AND_E, version: 3 });

        expect(overFirst).toEqual({ c: 1, d: 1, e: 0 });
        expect(await readCopiesPerChild(relay, frame)).toEqual({ c: 1, d: 1, e: 1 });
    });
});
