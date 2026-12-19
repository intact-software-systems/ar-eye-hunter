import { describe, expect, it, vi } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import type { ALAckAlgo } from '@shared/al-contracts/al-policy.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';

import { toAcceptedLayout, toPromotedLayout, type SessionNextHops } from './rtc-layout-mesh-fixture.ts';
import {
    acknowledgeAtOrigin,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    useFakeClock,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';

import { ROOM_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';

/** The ruling of 2026-12-19 (F1): without a layout that places the audience, only in-audience direct neighbours get a copy. */
type Receipt = 'receiver' | 'hop' | 'none';

/** The origin's direct edges to `b` and `c`, the adjacency each case's layout carries; `undefined`: none. */
interface UnplacedLayout {
    readonly name: string;
    readonly nextHopsBySessionId: OverlayInfo['nextHopsBySessionId'];
}

/** No adjacency at all, and one that places the origin's neighbours but not `d`. */
const LAYOUTS_WITHOUT_D: readonly UnplacedLayout[] = [
    { name: 'a layout without an adjacency', nextHopsBySessionId: undefined },
    { name: 'a layout that does not place d', nextHopsBySessionId: { a: ['b', 'c'], b: ['a'], c: ['a'] } }
];

/** `d` below `b`; `c` a direct leaf. */
const D_BELOW_B: SessionNextHops = { a: ['b', 'c'], b: ['a', 'd'], c: ['a'], d: ['b'] };

/** `d` below `c`; `b` a direct leaf. */
const D_BELOW_C: SessionNextHops = { a: ['b', 'c'], b: ['a'], c: ['a', 'd'], d: ['c'] };

/** Past the first receipt retry (2.5 s) and well inside the send's 30 s deadline. */
const AFTER_FIRST_RETRY_MS = 3_000;

describe('the RTC origin\'s first send of a frozen room send its layout cannot route', () => {
    useFakeClock();

    // A layout that places b already prunes c; only a layout without an adjacency cannot.
    it.each(['receiver', 'none'] as const)(
        'over a layout without an adjacency, sends a %s send frozen to the direct neighbour b to b alone, and nothing to the neighbour c outside its audience',
        async (ack) => {
            const origin = createOrigin(undefined);

            const frame = await sendFrozen(origin, { listed: ['b'], ack });

            expect(resolveALFrozenMulticastAudience(frame.targets)?.recipientPeerIds).toEqual(['b']);
            expect(readCopies(origin, 'b', frame)).toBe(1);
            expect(readCopies(origin, 'c', frame)).toBe(0);
        }
    );

    it.each(LAYOUTS_WITHOUT_D.flatMap((layout) => (['receiver', 'hop', 'none'] as const).map((ack) => [layout.name, ack, layout] as const)))(
        'over %s, sends a %s send frozen to b and to d, which no layout edge reaches yet, to b alone, and nothing to c',
        async (_name, ack, layout) => {
            const origin = createOrigin(layout.nextHopsBySessionId);

            const frame = await sendFrozen(origin, { listed: ['b', 'd'], ack });

            expect(resolveALFrozenMulticastAudience(frame.targets)?.recipientPeerIds).toEqual(['b', 'd']);
            expect(readCopies(origin, 'b', frame)).toBe(1);
            expect(readCopies(origin, 'c', frame)).toBe(0);
        }
    );

    it.each(LAYOUTS_WITHOUT_D.flatMap((layout) => (['receiver', 'none'] as const).map((ack) => [layout.name, ack, layout] as const)))(
        'over %s, sends a %s send frozen to d alone to no neighbour, then through b once a layout puts d below b, and never to c',
        async (_name, ack, layout) => {
            const origin = createOrigin(layout.nextHopsBySessionId);

            const frame = await sendFrozen(origin, { listed: ['d'], ack });

            expect(readCopies(origin, 'b', frame)).toBe(0);
            expect(readCopies(origin, 'c', frame)).toBe(0);

            acceptLayout(origin, D_BELOW_B);
            await vi.advanceTimersByTimeAsync(AFTER_FIRST_RETRY_MS);

            expect(readCopies(origin, 'b', frame)).toBeGreaterThan(0);
            expect(readCopies(origin, 'c', frame)).toBe(0);
        }
    );

    // Whether every receipt mode serves a held recipient once a layout places it is the open question of this slice: only a
    // logical receipt's retry re-plans a dispatched send today.
    it.each(LAYOUTS_WITHOUT_D.flatMap((layout) => (['receiver', 'hop', 'none'] as const).map((ack) => [layout.name, ack, layout] as const)))(
        'over %s, serves the held recipient d of a %s send frozen to b and to d through c once a layout puts d below c',
        async (_name, ack, layout) => {
            const origin = createOrigin(layout.nextHopsBySessionId);
            const frame = await sendFrozen(origin, { listed: ['b', 'd'], ack });
            const sentToCBefore = readCopies(origin, 'c', frame);
            // b answers at once, so no retry of b's own copy stands in for the copy d is owed.
            if (ack !== 'none') {
                await acknowledgeLeaf(origin, frame, 'b');
            }

            acceptLayout(origin, D_BELOW_C);
            await vi.advanceTimersByTimeAsync(AFTER_FIRST_RETRY_MS);

            expect(sentToCBefore).toBe(0);
            expect(readCopies(origin, 'c', frame)).toBeGreaterThan(0);
        }
    );

    it.each(LAYOUTS_WITHOUT_D.flatMap((layout) => (['receiver', 'none'] as const).map((ack) => [layout.name, ack, layout] as const)))(
        'over %s, still sends an unrestricted %s room send to every direct neighbour, each in its audience',
        async (_name, ack, layout) => {
            const origin = createOrigin(layout.nextHopsBySessionId);

            const frame = await sendFrozen(origin, { listed: undefined, ack });

            expect(resolveALFrozenMulticastAudience(frame.targets)?.recipientPeerIds).toEqual(['b', 'c', 'd']);
            expect(readCopies(origin, 'b', frame)).toBe(1);
            expect(readCopies(origin, 'c', frame)).toBe(1);
        }
    );
});

interface FrozenSendInput {
    /** The room send's recipient list; `undefined`: the whole room. */
    readonly listed: readonly string[] | undefined;
    readonly ack: Receipt;
}

/** The origin `a` of a room of `a` to `d`, with ready edges to `b` and `c` and the layout `nextHopsBySessionId`. */
function createOrigin(nextHopsBySessionId: OverlayInfo['nextHopsBySessionId']): RtcOriginOverlayFixture {
    return createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(['a', 'b', 'c', 'd'], 4),
        nextHopPeerIds: ['b', 'c'],
        nextHopsBySessionId
    });
}

function acceptLayout(origin: RtcOriginOverlayFixture, tree: SessionNextHops): void {
    const accepted = toAcceptedLayout(createOriginSnapshot(['a', 'b', 'c', 'd'], 4), toPromotedLayout(tree), 'a');
    origin.groups.accept('room', accepted.snapshot);
    origin.acceptOverlay(accepted.overlay);
}

/** Sends one at-least-once room send and answers the frozen message the origin admitted. */
async function sendFrozen(origin: RtcOriginOverlayFixture, input: FrozenSendInput): Promise<ALMessage> {
    const admitted = await origin.manager.enqueueLegIfAbsent(createRoomSend(input), 'hold');
    await vi.advanceTimersByTimeAsync(0);
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    return admitted.message;
}

function createRoomSend(input: FrozenSendInput): ALMessage {
    const frame = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: 'unplaced', contextId: ORIGIN_ROOM.groupId },
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { text: 'unplaced' },
        options: {
            ack: input.ack === 'none' ? 'none' : 'all-logical-recipients',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            traceId: 'trace-unplaced',
            groupRef: ORIGIN_ROOM,
            recipientPeerIds: input.listed
        }
    });
    return input.ack === 'hop' ? { ...frame, qos: { ...frame.qos, ack: { algo: input.ack satisfies ALAckAlgo } } } : frame;
}

function readCopies(origin: RtcOriginOverlayFixture, peerId: string, message: ALMessage): number {
    return origin.channels[peerId]!.sent.filter((copy) => copy.id.msgId === message.id.msgId).length;
}

async function acknowledgeLeaf(origin: RtcOriginOverlayFixture, message: ALMessage, fromPeerId: string): Promise<void> {
    await acknowledgeAtOrigin(origin.manager, {
        msgId: message.id.msgId,
        fromPeerId,
        logicalRecipientPeerId: fromPeerId,
        status: 'subtree-complete',
        key: ROOM_PUBLICATION_CRYPTO
    });
}
