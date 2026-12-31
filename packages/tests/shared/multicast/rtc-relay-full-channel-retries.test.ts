import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';

import { SimulatedNativeRtcDataChannel } from '../native-rtc-connection-fixture.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../signature/publication-crypto-fixtures.ts';
import {
    createOriginOverlay,
    createOriginSnapshot,
    ORIGIN_ROOM,
    toOriginFrozenTargets,
    useFakeClock
} from './rtc-origin-overlay-fixture.ts';
import { signPublication } from './rtc-publication-proof-fixtures.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';

/** The relay `b` between the sender `a` and the child `c`. */
const TREE = { a: ['b'], b: ['a', 'c'], c: ['b'] };
const HIGH_WATERMARK_BYTES = 64 * 1_024;
const COPIES = 5;
const FULL_FOR_SECONDS = 10;
/** One a second while the channel is full, and one when it has room again. */
const MOST_REFUSED_TRIES_OF_A_COPY = FULL_FOR_SECONDS + 1;

async function createFrame(name: string): Promise<ALMessage> {
    const frame = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'position', resourceId: name, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'position.frame.v1',
        resource: { name },
        options: { reliability: 'best-effort', ack: 'none', ttlMs: 30_000, qos: { durability: { algo: 'volatile' } } }
    });
    return await signPublication(ROOM_PUBLICATION_CRYPTO, {
        ...frame,
        targets: { ...toOriginFrozenTargets(['b', 'c'], 4), groupRef: ORIGIN_ROOM },
        constraints: { ...frame.constraints, expiresAtMs: frame.id.ts + 30_000 }
    });
}

function createRelay(): RtcRelayOverlayFixture {
    return createRtcRelayOverlayFixture({
        selfPeerId: 'b',
        snapshot: createOriginSnapshot(['a', 'b', 'c'], 4),
        neighbourPeerIds: ['a', 'c'],
        initialOverlay: createOriginOverlay(TREE.b, TREE),
        overlayIds: [toScopedOverlayId(ORIGIN_ROOM)]
    });
}

function readNativeChannel(relay: RtcRelayOverlayFixture, peerId: string): SimulatedNativeRtcDataChannel {
    const { dc } = relay.readLane(peerId).status;
    if (!(dc instanceof SimulatedNativeRtcDataChannel)) {
        throw new Error(`No simulated channel to ${peerId}`);
    }
    return dc;
}

/** What a relay does with the copies it holds for `c` while that channel is full for ten seconds, and once it drains. */
async function holdCopiesAtFullChannel() {
    const relay = createRelay();
    await relay.receive(await createFrame('first'), 'a');
    const channel = readNativeChannel(relay, 'c');
    channel.bufferedAmount = HIGH_WATERMARK_BYTES;
    const names = Array.from({ length: COPIES }, (_, index) => `waiting-${index}`);
    await relay.receiveEach(await Promise.all(names.map(createFrame)), 'a');
    await vi.advanceTimersByTimeAsync(FULL_FOR_SECONDS * 1_000);
    const refusals = relay.outboundSettlements.flatMap((settlement) =>
        settlement.kind === 'attempt-settled' && settlement.outcome === 'not-ready' ? [settlement.detail] : []
    );
    channel.bufferedAmount = 0;
    await channel.drain();
    await vi.advanceTimersByTimeAsync(1_000);
    return { names, refusals, sentNames: relay.getSent('c').map(({ route }) => route.resourceId) };
}

describe('a relay whose channel to a child is full', () => {
    useFakeClock();

    it('is refused by the channel\'s high watermark alone, and sends every copy once there is room', async () => {
        const { names, refusals, sentNames } = await holdCopiesAtFullChannel();

        expect(new Set(refusals)).toEqual(new Set(['RTC channel for peer c is backpressured']));
        expect(sentNames.toSorted()).toEqual(['first', ...names].toSorted());
    });

    // Fails today with 1,015 refusals: each copy asks again every 50 ms (D184). Drop `fails` with the correction.
    it.fails('asks the channel again for each copy at most once a second', async () => {
        const { refusals } = await holdCopiesAtFullChannel();

        expect(refusals.length).toBeLessThanOrEqual(COPIES * MOST_REFUSED_TRIES_OF_A_COPY);
    });
});
