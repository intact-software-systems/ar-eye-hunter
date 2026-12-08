import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';

import { toAcceptedLayout, toPromotedLayout, type SessionNextHops } from './rtc-layout-mesh-fixture.ts';
import {
    createOriginOverlay,
    createOriginReceiverMulticast,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    enqueueAndDrain,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';

/**
 * What a relay does with the copy it forwarded when its child answers not yet in sync, or never answers. The origin's
 * own retries are never carried to the relay: the relay's re-send is what is under test.
 */

type ChildAnswer = 'awaits-layout-promotion' | 'awaits-room-snapshot' | 'never';

interface RelayChain {
    readonly origin: RtcOriginOverlayFixture;
    readonly relay: RtcRelayOverlayFixture;
    readonly child: RtcRelayOverlayFixture;
    readonly frame: ALMessage;
    readonly answer: ChildAnswer;
    /** How many frames of each directed edge the exchange already carried. */
    readonly carried: { down: number; up: number; toOrigin: number; };
}

const CHAIN: SessionNextHops = { a: ['c'], c: ['a', 'd'], d: ['c'] };

/** The origin `a` sends one at-least-once frame through the relay `c` to its child `d`. */
async function forwardThroughRelay(answer: ChildAnswer): Promise<RelayChain> {
    const snapshot = createOriginSnapshot(['a', 'c', 'd'], 4);
    const origin = createRtcOriginOverlayFixture({ snapshot, nextHopPeerIds: ['c'], nextHopsBySessionId: CHAIN });
    const relay = createRtcRelayOverlayFixture({
        selfPeerId: 'c',
        snapshot,
        neighbourPeerIds: ['a', 'd'],
        initialOverlay: createOriginOverlay(CHAIN.c!, CHAIN)
    });
    // Awaiting the promotion, the child still holds a layout without `c` accepted, and the one that names it planned.
    const awaitsPromotion = answer === 'awaits-layout-promotion';
    const child = createRtcRelayOverlayFixture({
        selfPeerId: 'd',
        snapshot,
        neighbourPeerIds: ['c'],
        initialOverlay: createOriginOverlay(awaitsPromotion ? [] : ['c'], CHAIN)
    });
    if (awaitsPromotion) {
        child.acceptPlannedOverlay(toAcceptedLayout(snapshot, toPromotedLayout(CHAIN), 'd').overlay);
    }
    const frame = createOriginReceiverMulticast(`relay-${answer}`);
    await enqueueAndDrain(origin.manager, frame);
    await relay.receive(origin.channels.c!.sent.find((sent) => sent.id.msgId === frame.id.msgId)!, 'a');
    return { origin, relay, child, frame, answer, carried: { down: 0, up: 0, toOrigin: 0 } };
}

/** The child takes the snapshot naming the layout it holds planned accepted, and promotes it. */
function promoteChild(chain: RelayChain): void {
    const promoted = toAcceptedLayout(createOriginSnapshot(['a', 'c', 'd'], 4), toPromotedLayout(CHAIN), 'd');
    chain.child.acceptSnapshotPromotion(promoted.snapshot, promoted.overlay);
}

/**
 * Carries the relay's copies to the child, the child's answers back, and the controls the relay sends the origin,
 * every 500 ms for `totalMs`.
 */
async function exchange(chain: RelayChain, totalMs: number): Promise<void> {
    for (let elapsedMs = 0; elapsedMs <= totalMs; elapsedMs += 500) {
        const down = await readCopiesToChild(chain);
        for (const copy of chain.answer === 'never' ? [] : down.slice(chain.carried.down)) {
            // A room floor above the child's snapshot makes it answer behind its room authority.
            const carried = chain.answer === 'awaits-room-snapshot'
                ? { ...copy, targets: { ...copy.targets!, minSnapshotVersion: 99 } } as ALMessage
                : copy;
            await chain.child.receive(carried, 'c');
        }
        chain.carried.down = down.length;
        const up = await chain.child.readSent('c');
        await chain.relay.receiveEach(up.slice(chain.carried.up), 'd');
        chain.carried.up = up.length;
        const toOrigin = await chain.relay.readSent('a');
        for (const control of toOrigin.slice(chain.carried.toOrigin)) {
            await chain.origin.manager.acceptControlMessage(control);
        }
        chain.carried.toOrigin = toOrigin.length;
        await vi.advanceTimersByTimeAsync(500);
    }
}

async function readCopiesToChild(chain: RelayChain): Promise<readonly ALMessage[]> {
    return (await chain.relay.readSent('d')).filter((sent) => sent.id.msgId === chain.frame.id.msgId);
}

async function readChildAnswers(chain: RelayChain): Promise<readonly (string | undefined)[]> {
    return (await chain.child.readSent('c')).map((sent) => {
        const control = parseALControlMessage(sent);
        return control?.type === 'nack' ? control.payload.reason : control?.type;
    });
}

function readSettlementKinds(chain: RelayChain, peer: 'origin' | 'relay'): readonly string[] {
    const settlements = peer === 'origin' ? chain.origin.settlements : chain.relay.outboundSettlements;
    return settlements.flatMap((settlement) => 'msgId' in settlement && settlement.msgId === chain.frame.id.msgId ? [settlement.kind] : []);
}

describe('a relay\'s copy to a child that answers not yet in sync, or never', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('the relay keeps an outbound row and a receipt for the copy it forwarded, owned by the origin', async () => {
        const chain = await forwardThroughRelay('never');

        const row = await chain.relay.readOutboundMessage(chain.frame.id.msgId);
        expect(row?.reference.senderId).toBe('a');
        expect(row?.policy.retryTracking).toEqual({ enabled: true, maxAttempts: 3 });
        expect(await chain.relay.readOutboundReceipt({ originPeerId: 'a', msgId: chain.frame.id.msgId })).toMatchObject({
            expectedPeerIds: ['d'],
            ackedPeerIds: [],
            timeoutMs: 2_000,
            maxAttempts: 3,
            attempts: 0
        });
    });

    it('a child that promotes after its not-yet-in-sync NACK gets the relay\'s re-sent copy, and the origin\'s receipt confirms its hop', async () => {
        const chain = await forwardThroughRelay('awaits-layout-promotion');

        await exchange(chain, 1_000);
        expect(await readChildAnswers(chain)).toEqual(['not-yet-in-sync']);
        promoteChild(chain);
        await exchange(chain, 10_000);

        expect.soft(await readChildAnswers(chain)).toEqual(['not-yet-in-sync', 'ack']);
        expect.soft(chain.child.delivered.map((message) => message.id.msgId)).toEqual([chain.frame.id.msgId]);
        expect.soft(await readCopiesToChild(chain)).toHaveLength(2);
        expect.soft(readSettlementKinds(chain, 'relay')).not.toContain('receipt-exhausted');
        expect.soft(readSettlementKinds(chain, 'origin')).not.toContain('receipt-exhausted');
        expect.soft(chain.origin.settlements).toContainEqual(
            expect.objectContaining({ kind: 'acknowledgement', msgId: chain.frame.id.msgId, complete: true, unconfirmedRecipientPeerIds: [] })
        );
    });
});
