import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    newALNackControlMessage,
    parseALControlMessage,
    type ALNackPayload
} from '@shared/al-contracts/al-control.ts';
import { toALOutboundWorkKey } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { toALOutboundEffectId } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';

import { toAcceptedLayout, toPromotedLayout, type SessionNextHops } from './rtc-layout-mesh-fixture.ts';
import {
    createOriginLatestWinsFrame,
    createOriginOverlay,
    createOriginReceiverMulticast,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    enqueueAndDrain,
    readCopies,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';

/**
 * What a relay does with the copy it forwarded when its child answers not yet in sync, or never answers. The origin's
 * own retries are never carried to the relay: the relay's re-send is what is under test.
 */

type ChildAnswer = 'in-sync' | 'awaits-layout-promotion' | 'awaits-room-snapshot' | 'never';

interface RelayChain {
    readonly origin: RtcOriginOverlayFixture;
    readonly relay: RtcRelayOverlayFixture;
    readonly child: RtcRelayOverlayFixture;
    readonly frame: ALMessage;
    readonly answer: ChildAnswer;
    readonly tree: SessionNextHops;
    /** How many frames of each directed edge the exchange already carried, and whether the child caught up. */
    readonly state: { down: number; up: number; toOrigin: number; childInSync: boolean; };
}

const CHAIN: SessionNextHops = { a: ['c'], c: ['a', 'd'], d: ['c'] };
/** The relay `c` forwards to `d` and to a second child `e`. */
const TWO_CHILDREN: SessionNextHops = { a: ['c'], c: ['a', 'd', 'e'], d: ['c'], e: ['c'] };
const NOT_OWNER = 'AL control is addressed to another outbound message owner';

/** The origin `a` sends `frame` through the relay `c` to its child `d`, and to every other child `tree` gives `c`. */
async function forwardThroughRelay(
    answer: ChildAnswer,
    tree: SessionNextHops = CHAIN,
    frame: ALMessage = createOriginReceiverMulticast(`relay-${answer}`)
): Promise<RelayChain> {
    const snapshot = createOriginSnapshot(Object.keys(tree), 4);
    const origin = createRtcOriginOverlayFixture({ snapshot, nextHopPeerIds: ['c'], nextHopsBySessionId: tree });
    const relay = createRtcRelayOverlayFixture({
        selfPeerId: 'c',
        snapshot,
        neighbourPeerIds: tree.c!,
        initialOverlay: createOriginOverlay(tree.c!, tree)
    });
    // Awaiting the promotion, the child still holds a layout without `c` accepted, and the one that names it planned.
    const awaitsPromotion = answer === 'awaits-layout-promotion';
    const child = createRtcRelayOverlayFixture({
        selfPeerId: 'd',
        snapshot,
        neighbourPeerIds: ['c'],
        initialOverlay: createOriginOverlay(awaitsPromotion ? [] : ['c'], tree)
    });
    if (awaitsPromotion) {
        child.acceptPlannedOverlay(toAcceptedLayout(snapshot, toPromotedLayout(tree), 'd').overlay);
    }
    const chain = { origin, relay, child, frame, answer, tree, state: { down: 0, up: 0, toOrigin: 0, childInSync: false } };
    await sendThroughRelay(chain, frame);
    return chain;
}

/** The origin sends `frame`, and the relay receives the origin's first copy of it. */
async function sendThroughRelay(chain: RelayChain, frame: ALMessage): Promise<void> {
    await enqueueAndDrain(chain.origin.manager, frame);
    await chain.relay.receive(chain.origin.channels.c!.sent.find((sent) => sent.id.msgId === frame.id.msgId)!, 'a');
}

/** The child catches up: it promotes the layout it holds planned, or its room reaches the frame's snapshot floor. */
function catchUpChild(chain: RelayChain): void {
    if (chain.answer === 'awaits-layout-promotion') {
        const promoted = toAcceptedLayout(
            createOriginSnapshot(Object.keys(chain.tree), 4),
            toPromotedLayout(chain.tree),
            'd'
        );
        chain.child.acceptSnapshotPromotion(promoted.snapshot, promoted.overlay);
    }
    chain.state.childInSync = true;
}

/**
 * Carries the relay's copies to the child, the child's answers back, and the controls the relay sends the origin,
 * every 500 ms for `totalMs`.
 */
async function exchange(chain: RelayChain, totalMs: number): Promise<void> {
    const { state } = chain;
    for (let elapsedMs = 0; elapsedMs <= totalMs; elapsedMs += 500) {
        const down = await chain.relay.readSent('d');
        for (const copy of chain.answer === 'never' ? [] : down.slice(state.down)) {
            // A room floor above the child's snapshot makes it answer behind its room authority.
            const carried = chain.answer === 'awaits-room-snapshot' && !state.childInSync
                ? { ...copy, targets: { ...copy.targets!, minSnapshotVersion: 99 } } as ALMessage
                : copy;
            await chain.child.receive(carried, 'c');
        }
        state.down = down.length;
        const up = await chain.child.readSent('c');
        await chain.relay.receiveEach(up.slice(state.up), 'd');
        state.up = up.length;
        const toOrigin = await chain.relay.readSent('a');
        for (const control of toOrigin.slice(state.toOrigin)) {
            await chain.origin.manager.acceptControlMessage(control);
        }
        state.toOrigin = toOrigin.length;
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

/** The relay's outbound verdict on every NACK it was handed, in order. */
function readRelayNackAdmissions(chain: RelayChain): readonly { outcome: string; reason: string; }[] {
    return chain.relay.outboundDiagnostics.flatMap((event) =>
        event.kind === 'control-admission' && 'nackReason' in event
            ? [{ outcome: event.outcome, reason: event.reason }]
            : []
    );
}

/** The child's first NACK to the relay, rewritten with `fields` under a control id of its own. */
async function toRewrittenChildNack(chain: RelayChain, fields: Partial<ALNackPayload>): Promise<ALMessage> {
    const [sent] = await chain.child.readSent('c');
    const control = parseALControlMessage(sent!);
    if (control?.type !== 'nack') {
        throw new Error('The child answered no NACK');
    }
    const payload = { ...control.payload, ...fields };
    return newALNackControlMessage(
        { ...sent!.id, senderId: payload.fromPeerId, msgId: `${sent!.id.msgId}-rewritten` },
        payload
    );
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

    it.each(['awaits-layout-promotion', 'awaits-room-snapshot'] as const)(
        'a child that catches up after its not-yet-in-sync NACK gets the relay\'s re-sent copy, and the origin\'s receipt confirms its hop (%s)',
        async (answer) => {
            const chain = await forwardThroughRelay(answer);

            await exchange(chain, 1_000);
            expect(await readChildAnswers(chain)).toEqual(['not-yet-in-sync']);
            catchUpChild(chain);
            await exchange(chain, 10_000);

            expect(readRelayNackAdmissions(chain)).toEqual([{ outcome: 'committed', reason: 'none' }]);
            expect(await readChildAnswers(chain)).toEqual(['not-yet-in-sync', 'ack']);
            expect(chain.child.delivered.map((message) => message.id.msgId)).toEqual([chain.frame.id.msgId]);
            expect(await readCopiesToChild(chain)).toHaveLength(2);
            expect(readSettlementKinds(chain, 'relay')).not.toContain('receipt-exhausted');
            expect(readSettlementKinds(chain, 'origin')).not.toContain('receipt-exhausted');
            expect(chain.origin.settlements).toContainEqual(
                expect.objectContaining({
                    kind: 'acknowledgement',
                    msgId: chain.frame.id.msgId,
                    complete: true,
                    unconfirmedRecipientPeerIds: []
                })
            );
        }
    );

    // Each charged window re-sends once; the child's repeated NACK is a duplicate of the one the relay holds.
    it('a child that never catches up ends the relay\'s receipt on its retry budget, one re-sent copy per window', async () => {
        const chain = await forwardThroughRelay('awaits-layout-promotion');
        const receipt = { originPeerId: 'a', msgId: chain.frame.id.msgId };

        await exchange(chain, 12_000);

        expect(await readCopiesToChild(chain)).toHaveLength(4);
        expect(await readChildAnswers(chain)).toEqual(Array(4).fill('not-yet-in-sync'));
        expect(readRelayNackAdmissions(chain).map((admission) => admission.outcome)).toEqual([
            'committed',
            'duplicate',
            'duplicate',
            'duplicate'
        ]);
        expect(readSettlementKinds(chain, 'relay').filter((kind) => kind === 'receipt-exhausted')).toHaveLength(1);
        expect(await chain.relay.readOutboundReceipt(receipt)).toMatchObject({ attempts: 3, ackedPeerIds: [] });
        expect(chain.child.delivered).toEqual([]);
    });

    // The relay's forward row re-sends on its receipt schedule; a not-yet-in-sync retry would re-plan it as the relay's own.
    it('the relay schedules no not-yet-in-sync retry for its child\'s NACK', async () => {
        const chain = await forwardThroughRelay('awaits-layout-promotion');

        await exchange(chain, 1_000);

        expect(readRelayNackAdmissions(chain)).toEqual([{ outcome: 'committed', reason: 'none' }]);
        const store = chain.relay.outboundAdmissionStore;
        const retryEffectId = toALOutboundEffectId(['nack-retry', chain.frame.id.msgId, 'not-yet-in-sync', 1]);
        expect(await store.readWork(toALOutboundWorkKey(store.namespace, retryEffectId))).toBeUndefined();
    });

    // The relay's forwarding plan names the recipients each copy serves; the re-send keeps them aligned with its copies.
    it('a relay with two children re-sends only to the child that answered not yet in sync', async () => {
        const chain = await forwardThroughRelay('awaits-layout-promotion', TWO_CHILDREN);

        await exchange(chain, 1_000);
        expect(await readChildAnswers(chain)).toEqual(['not-yet-in-sync']);
        catchUpChild(chain);
        await exchange(chain, 3_000);

        expect(await readCopiesToChild(chain)).toHaveLength(2);
        expect(await readChildAnswers(chain)).toEqual(['not-yet-in-sync', 'ack']);
        expect(chain.child.delivered.map((message) => message.id.msgId)).toEqual([chain.frame.id.msgId]);
        expect(readCopies(await chain.relay.readSent('e'), chain.frame)).toBe(1);
    });

    it('a latest-wins frame the child answered not yet in sync is not re-sent once superseded: the child gets its replacement alone', async () => {
        const replacement = createOriginLatestWinsFrame(2, 'all-logical-recipients');
        const chain = await forwardThroughRelay('awaits-layout-promotion', CHAIN, createOriginLatestWinsFrame(1, 'all-logical-recipients'));

        await exchange(chain, 1_000);
        await sendThroughRelay(chain, replacement);
        await exchange(chain, 1_000);
        expect(await readChildAnswers(chain)).toEqual(['not-yet-in-sync', 'not-yet-in-sync']);
        catchUpChild(chain);
        await exchange(chain, 10_000);

        expect(await readCopiesToChild(chain)).toHaveLength(1);
        expect(chain.child.delivered.map((message) => message.ordering?.seq)).toEqual([2]);
        expect(await readChildAnswers(chain)).not.toContain('gap');
    });

    it('a NACK the child repeats before the relay\'s window re-sends nothing beyond that window', async () => {
        const chain = await forwardThroughRelay('awaits-layout-promotion');

        await exchange(chain, 0);
        const [nack] = await chain.child.readSent('c');
        await chain.relay.receiveEach([nack!, nack!, await toRewrittenChildNack(chain, {})], 'd');
        await exchange(chain, 2_000);

        // The child's first NACK, its two repeats and a copy under another control id, then its answer to the re-send.
        expect(readRelayNackAdmissions(chain).map((admission) => admission.outcome)).toEqual([
            'committed',
            'duplicate',
            'duplicate',
            'duplicate',
            'duplicate'
        ]);
        expect(await readCopiesToChild(chain)).toHaveLength(2);
    });

    it('the relay refuses a not-yet-in-sync NACK from a peer it did not forward the copy to, or naming another origin', async () => {
        const chain = await forwardThroughRelay('awaits-layout-promotion');
        await exchange(chain, 0);

        await chain.relay.receive(await toRewrittenChildNack(chain, { fromPeerId: 'a', logicalRecipientPeerId: 'a' }), 'a');
        await chain.relay.receive(await toRewrittenChildNack(chain, { originPeerId: 'd' }), 'd');

        expect(readRelayNackAdmissions(chain).slice(1)).toEqual([
            { outcome: 'rejected', reason: expect.stringContaining(NOT_OWNER) },
            {
                outcome: 'rejected',
                reason: expect.stringContaining('AL NACK names another origin than this outbound message owner')
            }
        ]);
    });

    it('the relay refuses its child\'s NACK of another reason as addressed to another owner', async () => {
        const chain = await forwardThroughRelay('awaits-layout-promotion');
        await exchange(chain, 0);

        await chain.relay.receive(await toRewrittenChildNack(chain, { reason: 'expired' }), 'd');

        expect(readRelayNackAdmissions(chain).slice(1)).toEqual([
            { outcome: 'rejected', reason: expect.stringContaining(NOT_OWNER) }
        ]);
    });

    it('a child in sync ACKs the forwarded copy, which completes the relay\'s receipt with no copy re-sent', async () => {
        const chain = await forwardThroughRelay('in-sync');

        await exchange(chain, 10_000);

        expect(await readChildAnswers(chain)).toEqual(['ack']);
        expect(await readCopiesToChild(chain)).toHaveLength(1);
        expect(readSettlementKinds(chain, 'relay')).not.toContain('receipt-exhausted');
        expect(chain.relay.outboundSettlements).toContainEqual(
            expect.objectContaining({ kind: 'acknowledgement', msgId: chain.frame.id.msgId, complete: true })
        );
    });

    // With no NACK the relay has no child to re-send to: its origin's retry carries a copy the child never answered.
    it('a child that never answers spends the relay\'s receipt attempts with no copy re-sent', async () => {
        const chain = await forwardThroughRelay('never');
        const receipt = { originPeerId: 'a', msgId: chain.frame.id.msgId };
        const attempts: (number | undefined)[] = [];

        for (let elapsedMs = 0; elapsedMs < 10_000; elapsedMs += 2_500) {
            await vi.advanceTimersByTimeAsync(2_500);
            await chain.relay.readSent('d');
            attempts.push((await chain.relay.readOutboundReceipt(receipt))?.attempts);
        }

        expect(attempts).toEqual([1, 2, 3, 3]);
        expect((await readCopiesToChild(chain)).length).toBe(1);
    });
});
