import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    newALAckControlMessage,
    newALNackControlMessage,
    parseALControlMessage,
    type ALAckStatus
} from '@shared/al-contracts/al-control.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import type { ALReceiptMode } from '@shared/al-contracts/al-policy.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/normalize-al-qos-policy.ts';
import { createVolatileALOutboundMemory, createVolatileALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundDispatchPlan } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    toALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import type { RtcLayoutsInForce } from '@shared/multicast/dispatch-plan/to-rtc-served-recipient-peer-ids.ts';
import {
    computeMissingRecipientRepair,
    planRtcFailedPeerRepair,
    toRtcTargetedRepairCopy
} from '@shared/multicast/web-rtc-overlay-missing-recipient-repair.ts';

import type { SessionNextHops } from './rtc-layout-mesh-fixture.ts';
import {
    acknowledgeAtOrigin,
    createOriginOverlay,
    createOriginReceiverMulticast,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    enqueueAndDrain,
    ORIGIN_ROOM,
    readSentTargets,
    toOriginDirectedSnapshot,
    toOriginFrozenTargets,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';
import { createRelayChain, type RelayChain } from './rtc-relay-chain-test-support.ts';
import { createRtcRelayOverlayFixture, type RtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';

import {
    signTestALReceiptControl,
    toTestALAckPayload,
    toTestALNackPayload,
    verifyTestALReceiptControl
} from '../../al-control-test-payloads.ts';
import { ROOM_PUBLICATION_CRYPTO, type AvailablePublicationCrypto } from '../signature/publication-crypto-fixtures.ts';

const ACK_TIMEOUT_MS = 2_000;
/** The default `at-least-once` retry budget of a receipt, read from the policy the origin plans with. */
const RETRY_BUDGET = normalizeALQosPolicy(createOriginReceiverMulticast('budget')).effective.retry.opts.maxAttempts;

describe('computeMissingRecipientRepair', () => {
    it('addresses a missing direct recipient and every hop whose subtree has not completed', () => {
        expect(computeMissingRecipientRepair({
            frozen: ['r', 'b', 'c', 'e'],
            confirmed: ['c'],
            tree: { nextHopPeerIds: ['r', 'c', 'e'], completedHopPeerIds: ['c'] },
            refusedHopPeerIds: [],
            adjacency: undefined
        })).toEqual({ nextHopPeerIds: ['r', 'e'] });
    });

    it('addresses no complete hop while another hop still owes, so a leaf whose ACK counted gets no copy', () => {
        expect(computeMissingRecipientRepair({
            frozen: ['r', 'b', 'c'],
            confirmed: ['r', 'c'],
            tree: { nextHopPeerIds: ['r', 'c'], completedHopPeerIds: ['c'] },
            refusedHopPeerIds: [],
            adjacency: undefined
        })).toEqual({ nextHopPeerIds: ['r'] });
    });

    it('skips a hop over the accepted tree whose subtree holds no missing recipient, though it never completed', () => {
        expect(computeMissingRecipientRepair({
            frozen: ['r', 'b', 'c'],
            confirmed: ['c'],
            tree: { nextHopPeerIds: ['r', 'x'], completedHopPeerIds: [] },
            refusedHopPeerIds: [],
            adjacency: {
                selfPeerId: 'a',
                nextHopsBySessionId: { a: ['r', 'x'], r: ['a', 'b'], b: ['r'], x: ['a', 'c'], c: ['x'] }
            }
        })).toEqual({ nextHopPeerIds: ['r'] });
    });

    // D587: a completed relay answers a repeated copy with the child ACKs it stored, so a recipient only its subtree
    // holds is re-forwarded through it, while a hop that still owes another recipient keeps its copy.
    it.each([
        { shape: 'alone', frozen: ['x', 'r', 'c'], expected: ['r'] },
        { shape: 'beside an open hop that owes another', frozen: ['x', 'd', 'r', 'c'], expected: ['x', 'r'] }
    ])('addresses a complete hop whose subtree alone holds a missing recipient, $shape', ({ frozen, expected }) => {
        expect(computeMissingRecipientRepair({
            frozen,
            confirmed: ['x', 'r'],
            tree: { nextHopPeerIds: ['x', 'r'], completedHopPeerIds: ['r'] },
            refusedHopPeerIds: [],
            adjacency: {
                selfPeerId: 'a',
                nextHopsBySessionId: { a: ['x', 'r'], x: ['a', 'd'], d: ['x'], r: ['a', 'c'], c: ['r'] }
            }
        })).toEqual({ nextHopPeerIds: expected });
    });

    // Without an adjacency nothing says which completed hop leads to the missing recipient, so every one gets a copy:
    // a bounded over-approximation, each completed hop answers with what it stored.
    it('addresses every complete hop over a bootstrap overlay when no hop still owes the missing recipient', () => {
        expect(computeMissingRecipientRepair({
            frozen: ['r', 'x', 'c'],
            confirmed: ['r', 'x'],
            tree: { nextHopPeerIds: ['r', 'x'], completedHopPeerIds: ['r', 'x'] },
            refusedHopPeerIds: [],
            adjacency: undefined
        })).toEqual({ nextHopPeerIds: ['r', 'x'] });
    });

    // D1118: a layout whose adjacency does not place the missing recipient proves no hop leads to it, so the retry
    // waits for a layout that places it instead of copying every completed hop.
    it.each<{ layout: string; below: Readonly<Record<string, readonly string[]>>; expected: readonly string[]; }>([
        { layout: 'does not place c', below: {}, expected: [] },
        { layout: 'puts c below x', below: { x: ['a', 'c'], c: ['x'] }, expected: ['x'] }
    ])('over a layout that $layout, addresses the completed hops toward c alone when no hop still owes', ({
        below,
        expected
    }) => {
        expect(computeMissingRecipientRepair({
            frozen: ['r', 'x', 'c'],
            confirmed: ['r', 'x'],
            tree: { nextHopPeerIds: ['r', 'x'], completedHopPeerIds: ['r', 'x'] },
            refusedHopPeerIds: [],
            adjacency: { selfPeerId: 'a', nextHopsBySessionId: { a: ['r', 'x'], r: ['a'], x: ['a'], ...below } }
        })).toEqual({ nextHopPeerIds: expected });
    });

    it('addresses nobody once every frozen recipient is confirmed', () => {
        expect(computeMissingRecipientRepair({
            frozen: ['r', 'b'],
            confirmed: ['b', 'r'],
            tree: { nextHopPeerIds: ['r', 'x'], completedHopPeerIds: [] },
            refusedHopPeerIds: [],
            adjacency: undefined
        })).toEqual({ nextHopPeerIds: [] });
    });
});

describe('the RTC retry of a receipt a recipient refused for good', () => {
    it('sends a refused direct recipient no copy without an accepted layout, and retries the silent one', () => {
        expect(planRefusedRetry({ mode: 'receiver', nextHopPeerIds: ['b', 'c'], failedPeerIds: ['b'], refusedPeerIds: ['c'] }).nextHopPeerIds)
            .toEqual(['b']);
    });

    it('plans no copy when the only route to an owed recipient runs through the refused hop', () => {
        expect(planRefusedRetry({ mode: 'receiver', nextHopPeerIds: ['c'], failedPeerIds: ['b'], refusedPeerIds: ['c'] }).nextHopPeerIds)
            .toEqual([]);
    });

    it('re-plans a hop retry around the refused hop as around the silent one', () => {
        expect(planRefusedRetry({ mode: 'hop', nextHopPeerIds: ['p1', 'p2', 'p3'], failedPeerIds: ['p2'], refusedPeerIds: ['p1'] }).nextHopPeerIds)
            .toEqual(['p3']);
    });

    it.each([{ mode: 'receiver', reads: 1 }, { mode: 'hop', reads: 0 }] as const)(
        'reads the layouts in force $reads times for a $mode retry: only the missing-recipient retry routes over them',
        ({ mode, reads }) => {
            expect(planRefusedRetry({ mode, nextHopPeerIds: ['b', 'c'], failedPeerIds: ['b'], refusedPeerIds: [] }).routingReads)
                .toBe(reads);
        }
    );
});

/** The layout `a`'s send went out on: `x` and the relay `r` its leaves. */
const X_AND_R_LEAVES: SessionNextHops = { a: ['x', 'r'], x: ['a'], r: ['a'] };

/** The newer layout: `x` below the relay `r`, and the frozen recipient `c` below `x`. */
const C_BELOW_X_BELOW_RELAY_R: SessionNextHops = { a: ['r'], r: ['a', 'x'], x: ['r', 'c'], c: ['x'] };

/** A retry for `c`, which the accepted layout puts below `y`, outside the frozen audience, below the relay `r`. */
const OUTSIDE_Y_ABOVE_C: OverlapRetryInput = {
    dispatchHopPeerIds: ['y', 'r'],
    frozen: ['r', 'c'],
    refusedPeerIds: [],
    completedHopPeerIds: ['y'],
    accepted: { a: ['r'], r: ['a', 'y'], y: ['r', 'c'], c: ['y'] },
    replaced: { a: ['y', 'r'], y: ['a'], r: ['a'] },
    servedByHop: { y: [], r: ['r', 'c'] }
};

describe('the RTC origin\'s receiver retry through a relay during a layout overlap (D1118)', () => {
    it('keeps a refused hop the relay carries visited in its copy, so the retry routes nothing through it', () => {
        expect(
            planOverlapRetry({
                dispatchHopPeerIds: ['x', 'r'],
                frozen: ['r', 'x', 'c'],
                refusedPeerIds: ['x'],
                completedHopPeerIds: [],
                accepted: C_BELOW_X_BELOW_RELAY_R,
                replaced: X_AND_R_LEAVES,
                servedByHop: { x: ['x', 'c'], r: ['r', 'x', 'c'] }
            }).copies
        ).toEqual([{ hopPeerId: 'r', visitedPeerIds: ['a', 'x', 'r'] }]);
    });

    it('keeps a hop outside the frozen audience visited when no recipient sits below it in the layout the relay carries it in', () => {
        expect(
            planOverlapRetry({
                dispatchHopPeerIds: ['y', 'r'],
                frozen: ['r', 'c'],
                refusedPeerIds: [],
                completedHopPeerIds: ['y'],
                accepted: { a: ['r'], r: ['a', 'y', 'c'], y: ['r'], c: ['r'] },
                replaced: { a: ['y', 'r'], y: ['a'], r: ['a'] },
                servedByHop: { y: [], r: ['r', 'c'] }
            }).copies
        ).toEqual([{ hopPeerId: 'r', visitedPeerIds: ['a', 'y', 'r'] }]);
    });

    it('leaves a hop outside the frozen audience unvisited when the frozen recipient sits below it in the layout the relay carries it in', () => {
        expect(planOverlapRetry(OUTSIDE_Y_ABOVE_C).copies).toEqual([{ hopPeerId: 'r', visitedPeerIds: ['a', 'r'] }]);
    });

    it('leaves a hop two relays carry unvisited in the first relay\'s copy alone, so it gets one copy', () => {
        expect(
            planOverlapRetry({
                dispatchHopPeerIds: ['x', 'r1', 'r2'],
                frozen: ['x', 'r1', 'r2', 'c'],
                refusedPeerIds: [],
                completedHopPeerIds: ['x'],
                accepted: { a: ['r1', 'r2'], r1: ['a', 'x'], r2: ['a', 'x'], x: ['r1', 'r2', 'c'], c: ['x'] },
                replaced: { a: ['x', 'r1', 'r2'], x: ['a'], r1: ['a'], r2: ['a'] },
                servedByHop: { x: ['x'], r1: ['x', 'r1', 'r2', 'c'], r2: ['x', 'r1', 'r2', 'c'] }
            }).copies
        ).toEqual([
            { hopPeerId: 'r1', visitedPeerIds: ['a', 'r1', 'r2'] },
            { hopPeerId: 'r2', visitedPeerIds: ['a', 'x', 'r1', 'r2'] }
        ]);
    });

    it('keeps a completed hop that confirmed as a recipient visited in the relay\'s copy when it leads to no missing recipient', () => {
        expect(
            planOverlapRetry({
                dispatchHopPeerIds: ['x', 'r'],
                frozen: ['r', 'x', 'c'],
                refusedPeerIds: [],
                completedHopPeerIds: ['x'],
                accepted: { a: ['r'], r: ['a', 'x', 'c'], x: ['r'], c: ['r'] },
                replaced: X_AND_R_LEAVES,
                servedByHop: { x: ['x'], r: ['r', 'x', 'c'] }
            }).copies
        ).toEqual([{ hopPeerId: 'r', visitedPeerIds: ['a', 'x', 'r'] }]);
    });

    it('states for each kept copy the recipients the re-plan states it serves', () => {
        expect(
            planOverlapRetry({
                dispatchHopPeerIds: ['x', 'r'],
                frozen: ['r', 'x', 'c'],
                refusedPeerIds: [],
                completedHopPeerIds: ['x'],
                accepted: C_BELOW_X_BELOW_RELAY_R,
                replaced: X_AND_R_LEAVES,
                servedByHop: { x: ['x'], r: ['r', 'c'] }
            }).servedRecipientPeerIds
        ).toEqual([['r', 'c']]);
    });

    // A re-routed retry sends no copy to a hop the repair refuses as a target, so it routes nothing through it either.
    it('keeps a hop a re-routed retry refuses as a target visited in the relay\'s copy, though the relay carries it toward the missing recipient', () => {
        const plan = planRtcFailedPeerRepair({
            msg: { ...createOriginReceiverMulticast('re-routed-retry'), targets: toOriginFrozenTargets(OUTSIDE_Y_ABOVE_C.frozen, 1) },
            request: {
                trigger: 'nack',
                repair: { enabled: true, algo: 'retransmit', maxAttempts: RETRY_BUDGET },
                failedPeerIds: ['c'],
                refusedPeerIds: [],
                completedHopPeerIds: [],
                missingRanges: []
            },
            selfPeerId: 'a',
            readRepairRouting: () => {
                throw new Error('a re-routed retry reads no layouts in force');
            },
            planOutgoingMessage: (msg) => toOverlapReplan(msg, OUTSIDE_Y_ABOVE_C),
            isRepairTargetAdmitted: (peerId) => peerId !== 'y'
        });

        expect(plan?.preparedMessages.map((prepared) => prepared.diagnostics?.visitedPeerIds)).toEqual([['a', 'y', 'r']]);
    });

    it('resends the relay\'s copy as planned while the replaced layout in force has no adjacency', () => {
        expect(
            planOverlapRetry({
                dispatchHopPeerIds: ['x', 'r'],
                frozen: ['r', 'x', 'c'],
                refusedPeerIds: [],
                completedHopPeerIds: ['x'],
                accepted: C_BELOW_X_BELOW_RELAY_R,
                replaced: undefined,
                servedByHop: { x: ['x'], r: ['r', 'x', 'c'] }
            }).copies
        ).toEqual([{ hopPeerId: 'r', visitedPeerIds: ['a', 'x', 'r'] }]);
    });
});

describe('the RTC origin\'s targeted repair copy to a relay during a layout overlap (D1126)', () => {
    it('keeps a hop whose terminal NACK refused the message visited in the relay\'s copy, though the relay carries it toward the frozen audience', () => {
        const repaired: OverlapRetryInput = {
            dispatchHopPeerIds: ['x', 'r'],
            frozen: ['x', 'c'],
            refusedPeerIds: ['x'],
            completedHopPeerIds: [],
            accepted: C_BELOW_X_BELOW_RELAY_R,
            replaced: X_AND_R_LEAVES,
            servedByHop: { x: ['x'], r: ['x', 'c'] }
        };
        const msg = { ...createOriginReceiverMulticast('targeted-refused'), targets: toOriginFrozenTargets(repaired.frozen, 1) };

        const copy = toRtcTargetedRepairCopy({
            dispatch: toOverlapReplan(msg, repaired),
            msg,
            peerId: 'r',
            selfPeerId: 'a',
            layouts: toOverlapLayouts(repaired),
            refusedPeerIds: repaired.refusedPeerIds
        });

        expect(copy.diagnostics?.visitedPeerIds).toEqual(['a', 'x', 'r']);
    });
});

describe('the RTC origin retry of a receiver receipt', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('retries only through the relay that still leads to a missing recipient, whose answer completes the receipt', async () => {
        const snapshot = createOriginSnapshot(['a', 'r', 'b', 'c'], 4);
        const fixture = createRtcOriginOverlayFixture({ snapshot, nextHopPeerIds: ['r', 'c'] });
        const relay = createRtcRelayOverlayFixture({ selfPeerId: 'r', snapshot, neighbourPeerIds: ['a', 'b'] });
        const message = createOriginReceiverMulticast('missing-b');
        await enqueueAndDrain(fixture.manager, message);
        await relay.receive(fixture.channels.r!.sent[0]!, 'a');
        // `b` delivers behind `r`; `r` confirms itself, relays its ACK and ends its subtree, but the r -> a leg loses all three.
        await relay.receive(await createChildAck({ msgId: message.id.msgId, fromPeerId: 'b', toPeerId: 'r', status: 'delivered' }), 'b');
        const lost = readAckTuples(await relay.readSent('a'));
        expect(lost.toSorted()).toEqual([['b', 'delivered'], ['r', 'accepted'], ['r', 'subtree-complete']]);
        // `c` is a leaf: its own delivered ACK completes its hop.
        await acknowledgeAtOrigin(fixture.manager, {
            msgId: message.id.msgId,
            fromPeerId: 'c',
            logicalRecipientPeerId: 'c',
            status: 'delivered',
            key: ROOM_PUBLICATION_CRYPTO
        });

        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 100);

        expect(readSentTargets(fixture.channels.r!)).toEqual([
            toOriginFrozenTargets(['r', 'b', 'c'], 4),
            toOriginFrozenTargets(['r', 'b', 'c'], 4)
        ]);
        expect(fixture.channels.c!.sent).toHaveLength(1);
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
            .toMatchObject({ mode: 'receiver', expectedPeerIds: ['r', 'b', 'c'], ackedPeerIds: ['c'] });

        await relay.receive(fixture.channels.r!.sent[1]!, 'a');
        const answer = (await relay.readSent('a')).filter(isAck).slice(lost.length);
        expect(readAckTuples(answer).toSorted()).toEqual([['b', 'delivered'], ['r', 'subtree-complete']]);
        for (const ack of answer) {
            await fixture.manager.acceptControlMessage(ack);
        }

        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
            .toBeUndefined();
        const settled = fixture.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1);
        expect(settled).toMatchObject({
            mode: 'receiver',
            complete: true,
            unconfirmedHopPeerIds: [],
            expectedRecipientPeerIds: ['r', 'b', 'c'],
            unconfirmedRecipientPeerIds: []
        });
        expect(settled?.kind === 'acknowledgement' && settled.confirmedRecipientPeerIds.toSorted()).toEqual(['b', 'c', 'r']);
    });

    // Decision 2's premise: a hop-end left out, as a failed signature leaves it, is a lost control the retry repairs.
    it('a recipient whose hop-end never arrives keeps its parent\'s row open, so the retry reaches it and its repeated ACK completes the receipt', async () => {
        const snapshot = createOriginSnapshot(['a', 'r', 'c'], 4);
        const fixture = createRtcOriginOverlayFixture({ snapshot, nextHopPeerIds: ['r'] });
        const relay = createRtcRelayOverlayFixture({ selfPeerId: 'r', snapshot, neighbourPeerIds: ['a', 'c'] });
        const leaf = createRtcRelayOverlayFixture({ selfPeerId: 'c', snapshot, neighbourPeerIds: ['r'] });
        const message = createOriginReceiverMulticast('lost-hop-end');
        await enqueueAndDrain(fixture.manager, message);
        await relay.receive(fixture.channels.r!.sent[0]!, 'a');
        await leaf.receive((await relay.readSent('c'))[0]!, 'r');
        // `c` delivers and ends its hop with its one ACK, which the c -> r leg loses.
        expect(readAckTuples(await leaf.readSent('r'))).toEqual([['c', 'delivered']]);
        const first = (await relay.readSent('a')).filter(isAck);
        expect(readAckTuples(first)).toEqual([['r', 'accepted']]);
        expect(await relay.readPendingAck({ msgId: message.id.msgId, fromPeerId: 'c' }))
            .toMatchObject({ expectedFromPeerIds: ['c'], ackedFromPeerIds: [] });
        for (const ack of first) {
            await fixture.manager.acceptControlMessage(ack);
        }

        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 100);

        expect(fixture.channels.r!.sent).toHaveLength(2);
        await relay.receive(fixture.channels.r!.sent[1]!, 'a');
        const copies = await relay.readSent('c');
        expect(copies).toHaveLength(2);
        await leaf.receive(copies[1]!, 'r');
        const repeated = (await leaf.readSent('r')).filter(isAck).slice(1);
        expect(readAckTuples(repeated)).toEqual([['c', 'delivered']]);
        for (const ack of repeated) {
            await relay.receive(ack, 'c');
        }
        // `r` confirms itself again on the retried copy, then relays `c` and ends its hop.
        const answer = (await relay.readSent('a')).filter(isAck).slice(first.length);
        expect(readAckTuples(answer).toSorted()).toEqual([['c', 'delivered'], ['r', 'accepted'], ['r', 'subtree-complete']]);
        for (const ack of answer) {
            await fixture.manager.acceptControlMessage(ack);
        }

        const settled = fixture.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1);
        expect(settled).toMatchObject({
            mode: 'receiver',
            complete: true,
            expectedRecipientPeerIds: ['r', 'c'],
            confirmedRecipientPeerIds: ['r', 'c'],
            unconfirmedRecipientPeerIds: []
        });
    });

    // The lost forwarded hop-end (S8-i, D587): the relay's own terminal ACK completes its hop at the origin, so the
    // origin's view of the tree calls `r` done while `c`, behind it, is still unrecorded. `c`'s hop-end is either its
    // confirming `delivered` ACK or, for a recipient outside the audience whose `not-subscribed` NACK never reached its
    // relay, the `subtree-complete-not-subscribed` hop-end that alone records it outside. D587 has a retried copy
    // re-forward the stored child ACKs from the relay's `acks` history; the retry has to reach the completed relay for
    // that to happen, over a bootstrap overlay that carries no adjacency and over an accepted layout that places `c`.
    it.each(
        [
            {
                hopEnd: 'delivered' as const,
                settled: { confirmedRecipientPeerIds: ['r', 'c'], outsideAudienceRecipientPeerIds: [] }
            },
            {
                hopEnd: 'subtree-complete-not-subscribed' as const,
                settled: { confirmedRecipientPeerIds: ['r'], outsideAudienceRecipientPeerIds: ['c'] }
            }
        ].flatMap((loss) => [
            { ...loss, layout: 'a bootstrap overlay', nextHopsBySessionId: undefined },
            { ...loss, layout: 'an accepted layout', nextHopsBySessionId: { a: ['r'], r: ['a', 'c'], c: ['r'] } }
        ])
    )(
        're-forwards a `$hopEnd` hop-end lost beside the relay\'s terminal ACK on the retry over $layout',
        async ({ hopEnd, settled, nextHopsBySessionId }) => {
            const chain = await createRelayChain(['a', 'r', 'c'], {});
            const fixture = createRtcOriginOverlayFixture({
                snapshot: chain.snapshot,
                nextHopPeerIds: ['r'],
                nextHopsBySessionId,
                publicationCrypto: chain.keys.a
            });
            const relay = createRtcRelayOverlayFixture({
                selfPeerId: 'r',
                snapshot: chain.snapshot,
                neighbourPeerIds: ['a', 'c'],
                publicationCrypto: chain.keys.r
            });
            const message = createOriginReceiverMulticast(`lost-forwarded-${hopEnd}-${nextHopsBySessionId ? 'layout' : 'bootstrap'}`);
            await enqueueAndDrain(fixture.manager, message);
            await relay.receive(fixture.channels.r!.sent[0]!, 'a');
            expect(await relay.readSent('c')).toHaveLength(1);
            const signed = await signTestALReceiptControl(chain.keys.c!, {
                type: 'ack',
                payload: toLeafAckPayload(message.id.msgId, hopEnd)
            });
            await relay.receive(toLeafControlMessage(signed), 'c');
            // `r` confirms itself, forwards `c`'s hop-end and ends its own hop; the r -> a leg loses only the forwarded one.
            const first = (await relay.readSent('a')).filter(isAck);
            expect(readAckTuples(first)).toEqual([['r', 'accepted'], ['c', hopEnd], ['r', 'subtree-complete']]);
            for (const ack of first.filter((candidate) => toControlSubject(candidate) === 'r')) {
                await fixture.manager.acceptControlMessage(ack);
            }
            expect(fixture.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1)).toMatchObject({
                confirmedHopPeerIds: ['r'],
                unconfirmedRecipientPeerIds: ['c'],
                complete: false
            });

            await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 100);

            // The retry still owes `c`, and the only route to it runs through the relay whose hop already completed.
            expect(fixture.channels.r!.sent).toHaveLength(2);
            await relay.receive(fixture.channels.r!.sent[1]!, 'a');
            const answer = (await relay.readSent('a')).filter(isAck).slice(first.length);
            expect(readAckTuples(answer).toSorted()).toEqual([['c', hopEnd], ['r', 'subtree-complete']]);
            for (const ack of answer) {
                await fixture.manager.acceptControlMessage(ack);
            }
            expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
                .toBeUndefined();
            expect(fixture.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1)).toMatchObject({
                mode: 'receiver',
                complete: true,
                ...settled,
                unconfirmedRecipientPeerIds: []
            });
        }
    );

    it('a recipient whose sign fails sends no control; the retry reaches it and its signed repeat completes the receipt', async () => {
        const chain = await createRelayChain(['a', 'r', 'c'], {});
        const snapshot = chain.snapshot;
        const fixture = createRtcOriginOverlayFixture({ snapshot, nextHopPeerIds: ['r'], publicationCrypto: chain.keys.a });
        const relay = createRtcRelayOverlayFixture({
            selfPeerId: 'r',
            snapshot,
            neighbourPeerIds: ['a', 'c'],
            publicationCrypto: chain.keys.r
        });
        const leaf = createRtcRelayOverlayFixture({
            selfPeerId: 'c',
            snapshot,
            neighbourPeerIds: ['r'],
            publicationCrypto: toSignFailingOnCall(chain.keys.c!, 1)
        });
        const message = createOriginReceiverMulticast('unsigned-hop-end');
        await enqueueAndDrain(fixture.manager, message);
        await relay.receive(fixture.channels.r!.sent[0]!, 'a');
        await leaf.receive((await relay.readSent('c'))[0]!, 'r');

        expect(await leaf.readSent('r')).toEqual([]);
        expect(leaf.diagnostics.filter((event) => event.kind === 'receipt-sign')).toEqual([
            expect.objectContaining({ targetMsgId: message.id.msgId, reason: expect.stringMatching(/^sign-failed: /) })
        ]);
        const first = (await relay.readSent('a')).filter(isAck);
        expect(readAckTuples(first)).toEqual([['r', 'accepted']]);
        expect(await relay.readPendingAck({ msgId: message.id.msgId, fromPeerId: 'c' }))
            .toMatchObject({ expectedFromPeerIds: ['c'], ackedFromPeerIds: [] });
        for (const ack of first) {
            await fixture.manager.acceptControlMessage(ack);
        }

        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 100);

        await relay.receive(fixture.channels.r!.sent[1]!, 'a');
        await leaf.receive((await relay.readSent('c'))[1]!, 'r');
        const repeated = (await leaf.readSent('r')).filter(isAck);
        expect(readAckTuples(repeated)).toEqual([['c', 'delivered']]);
        expect(await verifyTestALReceiptControl(chain.keys.c!, repeated[0]!)).toBe(true);
        for (const ack of repeated) {
            await relay.receive(ack, 'c');
        }
        const answer = (await relay.readSent('a')).filter(isAck).slice(first.length);
        const forwarded = answer.filter((ack) => readAckTuples([ack])[0]?.[0] === 'c');
        expect(readAckTuples(forwarded)).toEqual([['c', 'delivered']]);
        expect(await verifyTestALReceiptControl(chain.keys.c!, forwarded[0]!)).toBe(true);
        expect(await verifyTestALReceiptControl(chain.keys.r!, forwarded[0]!)).toBe(false);
        for (const ack of answer) {
            await fixture.manager.acceptControlMessage(ack);
        }

        expect(fixture.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1)).toMatchObject({
            mode: 'receiver',
            complete: true,
            confirmedRecipientPeerIds: ['r', 'c'],
            unconfirmedRecipientPeerIds: []
        });
    });

    it('a counted relay whose terminal ACK\'s sign fails leaves its hop unconfirmed and the receipt complete on the recipients\' own ACKs', async () => {
        const { origin, relay, message } = await createRelayTerminalChain('unsigned-relay-terminal');

        const first = (await relay.readSent('a')).filter(isAck);
        expect(readAckTuples(first).toSorted()).toEqual([['c', 'delivered'], ['r', 'accepted']]);
        expect(relay.diagnostics.filter((event) => event.kind === 'receipt-sign')).toEqual([
            expect.objectContaining({ targetMsgId: message.id.msgId, reason: expect.stringMatching(/^sign-failed: /) })
        ]);
        for (const ack of first) {
            await origin.manager.acceptControlMessage(ack);
        }
        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 100);

        expect(origin.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1)).toMatchObject({
            mode: 'receiver',
            complete: true,
            confirmedRecipientPeerIds: ['r', 'c'],
            unconfirmedRecipientPeerIds: [],
            confirmedHopPeerIds: [],
            unconfirmedHopPeerIds: ['r']
        });
        expect(origin.channels.r!.sent).toHaveLength(1);
    });

    it('a copy that reaches a counted relay again is answered with a signed terminal ACK', async () => {
        const { chain, origin, relay } = await createRelayTerminalChain('relay-terminal-reanswer');
        const first = (await relay.readSent('a')).filter(isAck);
        expect(readOwnTerminals(first, 'r')).toEqual([]);

        await relay.receive(origin.channels.r!.sent[0]!, 'a');

        const terminals = readOwnTerminals((await relay.readSent('a')).filter(isAck).slice(first.length), 'r');
        expect(terminals).toHaveLength(1);
        expect(await verifyTestALReceiptControl(chain.keys.r!, terminals[0]!)).toBe(true);
        expect(await verifyTestALReceiptControl(chain.keys.c!, terminals[0]!)).toBe(false);
    });

    it('a counted relay whose terminal ACK\'s sign fails while a recipient below it is unconfirmed is reached by the retry and completes the receipt signed', async () => {
        const { chain, origin, relay } = await createRelayTerminalChain('relay-terminal-retried');
        // The r -> a leg loses `c`'s relayed ACK, so the origin still misses `c`.
        const first = (await relay.readSent('a')).filter(isAck);
        for (const ack of first.filter((candidate) => readAckTuples([candidate])[0]?.[0] === 'r')) {
            await origin.manager.acceptControlMessage(ack);
        }

        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 100);

        expect(origin.channels.r!.sent).toHaveLength(2);
        await relay.receive(origin.channels.r!.sent[1]!, 'a');
        const answer = (await relay.readSent('a')).filter(isAck).slice(first.length);
        const terminals = readOwnTerminals(answer, 'r');
        expect(terminals).toHaveLength(1);
        expect(await verifyTestALReceiptControl(chain.keys.r!, terminals[0]!)).toBe(true);
        for (const ack of answer) {
            await origin.manager.acceptControlMessage(ack);
        }
        expect(origin.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1)).toMatchObject({
            mode: 'receiver',
            complete: true,
            confirmedRecipientPeerIds: ['r', 'c'],
            confirmedHopPeerIds: ['r'],
            unconfirmedHopPeerIds: []
        });
    });

    it('confirms a hop whose recipient relays all acknowledged, and retries only toward the recipient still missing', async () => {
        const snapshot = createOriginSnapshot(['a', 'r', 'c', 'b', 'd'], 4);
        const fixture = createRtcOriginOverlayFixture({ snapshot, nextHopPeerIds: ['r', 'd'] });
        const parent = createRtcRelayOverlayFixture({ selfPeerId: 'r', snapshot, neighbourPeerIds: ['a', 'c'] });
        const child = createRtcRelayOverlayFixture({ selfPeerId: 'c', snapshot, neighbourPeerIds: ['r', 'b'] });
        const message = createOriginReceiverMulticast('finished-subtree');
        await enqueueAndDrain(fixture.manager, message);
        await parent.receive(fixture.channels.r!.sent[0]!, 'a');
        await child.receive((await parent.readSent('c'))[0]!, 'r');
        await child.receive(await createChildAck({ msgId: message.id.msgId, fromPeerId: 'b', toPeerId: 'c', status: 'delivered' }), 'b');
        for (const ack of (await child.readSent('r')).filter(isAck)) {
            await parent.receive(ack, 'c');
        }
        const parentAcks = (await parent.readSent('a')).filter(isAck);
        for (const ack of parentAcks) {
            await fixture.manager.acceptControlMessage(ack);
        }

        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 100);

        expect(readAckTuples(parentAcks).toSorted()).toEqual([
            ['b', 'delivered'],
            ['c', 'accepted'],
            ['r', 'accepted'],
            ['r', 'subtree-complete']
        ]);
        expect(fixture.channels.r!.sent).toHaveLength(1);
        expect(readSentTargets(fixture.channels.d!)).toEqual([
            toOriginFrozenTargets(['r', 'c', 'b', 'd'], 4),
            toOriginFrozenTargets(['r', 'c', 'b', 'd'], 4)
        ]);
        expect(fixture.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1)).toMatchObject({
            mode: 'receiver',
            confirmedHopPeerIds: ['r'],
            unconfirmedHopPeerIds: ['d'],
            unconfirmedRecipientPeerIds: ['d'],
            complete: false
        });
    });

    it('relays a child recipient relay once and completes its hop on the terminal ACK that follows its accepted ACK', async () => {
        const snapshot = createOriginSnapshot(['a', 'r', 'c'], 4);
        const fixture = createRtcOriginOverlayFixture({ snapshot, nextHopPeerIds: ['r'] });
        const relay = createRtcRelayOverlayFixture({ selfPeerId: 'r', snapshot, neighbourPeerIds: ['a', 'c'] });
        const message = createOriginReceiverMulticast('accepted-then-terminal');
        await enqueueAndDrain(fixture.manager, message);
        await relay.receive(fixture.channels.r!.sent[0]!, 'a');

        for (const status of ['accepted', 'subtree-complete', 'subtree-complete'] as const) {
            await relay.receive(await createChildAck({ msgId: message.id.msgId, fromPeerId: 'c', toPeerId: 'r', status }), 'c');
        }

        expect(readAckTuples(await relay.readSent('a')).toSorted()).toEqual([
            ['c', 'accepted'],
            ['r', 'accepted'],
            ['r', 'subtree-complete']
        ]);
    });

    it('names the relay as its confirmed hop and the recipient behind it as its confirmed recipient (R-S2c-ii-6)', async () => {
        const fixture = createRtcOriginOverlayFixture({ snapshot: createOriginSnapshot(['a', 'r', 'b'], 4), nextHopPeerIds: ['r'] });
        const message = createOriginReceiverMulticast('hop-and-recipient');
        await enqueueAndDrain(fixture.manager, message);
        const acknowledgements = () => fixture.settlements.filter((settlement) => settlement.kind === 'acknowledgement');

        await acknowledgeAtOrigin(fixture.manager, {
            msgId: message.id.msgId,
            fromPeerId: 'r',
            logicalRecipientPeerId: 'b',
            status: 'delivered',
            key: ROOM_PUBLICATION_CRYPTO
        });
        expect(acknowledgements().at(-1)).toMatchObject({
            mode: 'receiver',
            confirmedHopPeerIds: [],
            unconfirmedHopPeerIds: ['r'],
            expectedRecipientPeerIds: ['r', 'b'],
            confirmedRecipientPeerIds: ['b'],
            unconfirmedRecipientPeerIds: ['r'],
            complete: false
        });

        await acknowledgeAtOrigin(fixture.manager, {
            msgId: message.id.msgId,
            fromPeerId: 'r',
            logicalRecipientPeerId: 'r',
            status: 'subtree-complete',
            key: ROOM_PUBLICATION_CRYPTO
        });
        expect(acknowledgements().at(-1)).toMatchObject({
            confirmedHopPeerIds: ['r'],
            unconfirmedHopPeerIds: [],
            // The confirmed recipients follow the frozen audience's order, like the other recipient lists.
            confirmedRecipientPeerIds: ['r', 'b'],
            unconfirmedRecipientPeerIds: [],
            complete: true
        });
    });

    it('names the next hops of the retried tree at settlement, never a hop that left before the retry', async () => {
        const fixture = createRtcOriginOverlayFixture({ snapshot: createOriginSnapshot(['a', 'r', 'c'], 4), nextHopPeerIds: ['r'] });
        const message = createOriginReceiverMulticast('retried-tree');
        await enqueueAndDrain(fixture.manager, message);
        fixture.groups.accept('room', createOriginSnapshot(['a', 'c'], 5));
        fixture.overlays.accept('room', createOriginOverlay(['c']));
        fixture.ready.peerIds = ['c'];
        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 100);
        expect(fixture.channels.c!.sent).toHaveLength(1);

        await acknowledgeAtOrigin(fixture.manager, {
            msgId: message.id.msgId,
            fromPeerId: 'c',
            logicalRecipientPeerId: 'c',
            status: 'delivered',
            key: ROOM_PUBLICATION_CRYPTO
        });

        expect(fixture.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1)).toMatchObject({
            mode: 'receiver',
            confirmedHopPeerIds: ['c'],
            unconfirmedHopPeerIds: [],
            confirmedRecipientPeerIds: ['c'],
            unconfirmedRecipientPeerIds: ['r'],
            complete: false
        });
    });

    it('never counts the terminal ACK of a relay outside the frozen audience as a logical confirmation', async () => {
        const fixture = createRtcOriginOverlayFixture({
            snapshot: createOriginSnapshot(['a', 'b'], 4),
            nextHopPeerIds: ['b']
        });
        const message = createOriginReceiverMulticast('late-relay');
        await enqueueAndDrain(fixture.manager, message);

        // `d` joined after the freeze: `b` relays its terminal ACK upward, and `d` may speak for itself.
        await acknowledgeAtOrigin(fixture.manager, {
            msgId: message.id.msgId,
            fromPeerId: 'b',
            logicalRecipientPeerId: 'd',
            status: 'delivered',
            key: ROOM_PUBLICATION_CRYPTO
        });
        await acknowledgeAtOrigin(fixture.manager, {
            msgId: message.id.msgId,
            fromPeerId: 'd',
            logicalRecipientPeerId: 'd',
            status: 'subtree-complete',
            key: ROOM_PUBLICATION_CRYPTO
        });

        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
            .toMatchObject({ mode: 'receiver', expectedPeerIds: ['b'], ackedPeerIds: [] });
        // `b` speaks for `d`, whom the receipt does not count, so no key answers for it; `d`'s own ACK is a hop fact the
        // validator refuses as confirming no peer.
        expect(fixture.diagnostics.flatMap((event) => event.kind === 'control-admission' ? [[event.outcome, event.reason, event.proofRefusal]] : [])).toEqual([
            ['rejected', 'AL control proof is refused: unknown-key; AL acknowledgement confirms no peer of the pending outbound receipt', 'unknown-key'],
            ['rejected', 'AL acknowledgement confirms no peer of the pending outbound receipt', undefined]
        ]);
    });

    it('resends to a hop outside the frozen audience on every retry, bounded by the receipt retry budget', async () => {
        const fixture = createRtcOriginOverlayFixture({ snapshot: createOriginSnapshot(['a', 'b'], 4), nextHopPeerIds: ['b'] });
        const message = createOriginReceiverMulticast('outside-hop');
        await enqueueAndDrain(fixture.manager, message);
        // `d` joins after the freeze and becomes the only hop; `b` now sits behind it and never answers.
        fixture.groups.accept('room', createOriginSnapshot(['a', 'b', 'd'], 5));
        fixture.overlays.accept('room', createOriginOverlay(['d']));
        fixture.ready.peerIds = ['d'];
        await acknowledgeAtOrigin(fixture.manager, {
            msgId: message.id.msgId,
            fromPeerId: 'd',
            logicalRecipientPeerId: 'd',
            status: 'subtree-complete',
            key: ROOM_PUBLICATION_CRYPTO
        });

        await vi.advanceTimersByTimeAsync(20 * ACK_TIMEOUT_MS);
        const retried = fixture.channels.d!.sent.length;
        await vi.advanceTimersByTimeAsync(20 * ACK_TIMEOUT_MS);

        expect(retried).toBe(RETRY_BUDGET);
        expect(fixture.channels.d!.sent).toHaveLength(RETRY_BUDGET);
    });

    it('retries a leader send only along the accepted path toward its unconfirmed director', async () => {
        const snapshot = toOriginDirectedSnapshot(createOriginSnapshot(['a', 'b', 'c', 'd'], 4), 'd', Date.now());
        const fixture = createRtcOriginOverlayFixture({
            snapshot,
            nextHopPeerIds: ['b', 'c'],
            nextHopsBySessionId: { a: ['b', 'c'], b: ['a'], c: ['a', 'd'], d: ['c'] }
        });
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'a',
                route: { topicId: 'chat', resourceId: 'leader-path', contextId: 'room' },
                groupRef: ORIGIN_ROOM,
                typeId: 'chat.message.v1',
                resource: {},
                options: { ack: 'group-leader', reliability: 'at-least-once', ttlMs: 30_000 }
            }
        );
        await enqueueAndDrain(fixture.manager, message);

        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 100);

        expect(readSentTargets(fixture.channels.c!)).toEqual([toOriginFrozenTargets(['d'], 4), toOriginFrozenTargets(['d'], 4)]);
        expect(fixture.channels.b!.sent).toEqual([]);
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
            .toMatchObject({ mode: 'leader', expectedPeerIds: ['d'], attempts: 1 });
    });

    it('acknowledges an origin alone in its room at once, with an empty frozen audience', async () => {
        const fixture = createRtcOriginOverlayFixture({ snapshot: createOriginSnapshot(['a'], 4), nextHopPeerIds: [] });
        const message = createOriginReceiverMulticast('alone');

        const admitted = await enqueueAndDrain(fixture.manager, message);

        expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
        expect(admitted.message.targets).toEqual(toOriginFrozenTargets([], 4));
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
            .toBeUndefined();
        expect(fixture.settlements.filter((settlement) => settlement.kind === 'acknowledgement')).toEqual([
            expect.objectContaining({
                msgId: message.id.msgId,
                mode: 'receiver',
                confirmedHopPeerIds: [],
                unconfirmedHopPeerIds: [],
                expectedRecipientPeerIds: [],
                confirmedRecipientPeerIds: [],
                unconfirmedRecipientPeerIds: [],
                complete: true
            })
        ]);
    });

    // S3a (D54): the store an alone origin's admission lands in is the one its durability names, and its
    // verdict says whether that store persists. A volatile default must never reach IndexedDB here.
    it.each(
        [
            { label: 'a volatile default', durability: undefined, lane: 'memory', durable: false },
            { label: 'a local-outbox', durability: 'local-outbox', lane: 'durable', durable: true }
        ] as const
    )('admits $label receiver send from an origin alone in its room to the $lane pair', async ({ durability, lane, durable }) => {
        const volatileStores = createVolatileALOutboundRuntimeStores(
            { decodePrepared: decodeALOutboundTransportMessage },
            createVolatileALOutboundMemory({}, undefined)
        );
        const fixture = createRtcOriginOverlayFixture({
            snapshot: createOriginSnapshot(['a'], 4),
            nextHopPeerIds: [],
            volatileStores
        });
        const original = createOriginReceiverMulticast(`alone-${lane}`);
        const message = durability === undefined ? original : { ...original, qos: { durability: { algo: durability } } };

        const admitted = await enqueueAndDrain(fixture.manager, message);

        expect(admitted.verdict).toMatchObject({ kind: 'admitted', durable });
        const [owning, other] = lane === 'memory'
            ? [volatileStores.admissionStore, fixture.resources.admissionStore]
            : [fixture.resources.admissionStore, volatileStores.admissionStore];
        expect(await owning.hasSentMessageAdmission(message.id.msgId)).toBe(true);
        expect(await other.hasSentMessageAdmission(message.id.msgId)).toBe(false);
        expect(fixture.settlements.filter((settlement) => settlement.kind === 'acknowledgement')).toEqual([
            expect.objectContaining({ msgId: message.id.msgId, complete: true })
        ]);
    });
});

describe('a relay forwarding what its child signed (S8-R6)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it.each(['delivered', 'accepted', 'not-subscribed', 'before-entry', 'gap'] as const)(
        'a forwarded %s reaches the origin with the recipient\'s own status, time and proof',
        async (kind) => {
            const { chain, origin, relay, message } = await createForwardingChain(`forwarded-${kind}`);
            const child = await signTestALReceiptControl(chain.keys.c!, toLeafControl(kind, message.id.msgId));
            const before = (await relay.readSent('a')).length;

            await relay.receive(toLeafControlMessage(child), 'c');

            const received = (await relay.readSent('a')).slice(before).filter((frame) => toControlSubject(frame) === 'c');
            expect(received).toHaveLength(1);
            expect(parseALControlMessage(received[0]!)).toEqual({
                type: child.type,
                payload: {
                    ...child.payload,
                    fromPeerId: 'r',
                    toPeerId: 'a',
                    ...(child.type === 'ack' ? { carrier: 'rtc' } : {}),
                    // The relay spends one of a gap NACK's relay hops, outside the recipient's proof (ruling 20), and
                    // forwards no more than one fewer than its own grant in the chain's three sessions, 2.
                    ...(child.type === 'nack' && child.payload.relayHopsLeft !== undefined ? { relayHopsLeft: 1 } : {})
                }
            });
            expect(await verifyTestALReceiptControl(chain.keys.c!, received[0]!)).toBe(true);
            expect(await verifyTestALReceiptControl(chain.keys.r!, received[0]!)).toBe(false);

            const admitted = await origin.manager.acceptControlMessage(received[0]!);
            const receipt = await origin.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId });
            expect({ admitted, acked: receipt?.ackedPeerIds, outside: receipt?.outsideAudiencePeerIds })
                .toEqual(FORWARDED_AT_ORIGIN[kind]);
        }
    );

    it('a not-subscribed hop-end whose NACK was lost reaches the origin as the recipient\'s own signed ACK', async () => {
        const { chain, origin, relay, message } = await createForwardingChain('forwarded-hop-end');
        const hopEnd = await signTestALReceiptControl(chain.keys.c!, {
            type: 'ack',
            payload: toLeafAckPayload(message.id.msgId, 'subtree-complete-not-subscribed')
        });
        const before = (await relay.readSent('a')).length;

        await relay.receive(toLeafControlMessage(hopEnd), 'c');

        const received = (await relay.readSent('a')).slice(before);
        const forwarded = received.filter((frame) => toControlSubject(frame) === 'c');
        expect(readAckTuples(forwarded)).toEqual([['c', 'subtree-complete-not-subscribed']]);
        expect(await verifyTestALReceiptControl(chain.keys.c!, forwarded[0]!)).toBe(true);
        for (const frame of received) {
            await origin.manager.acceptControlMessage(frame);
        }
        expect(await origin.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
            .toBeUndefined();
        expect(origin.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1)).toMatchObject({
            mode: 'receiver',
            confirmedRecipientPeerIds: ['r'],
            outsideAudienceRecipientPeerIds: ['c']
        });
    });
});

describe('the RTC origin verdict when it owns no child (R-S2c-ii-9a)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    // An origin with room members but no copy to send has no route: `no-route` is the verdict a fallback
    // carrier takes over, where it used to be skipped as a planner drop.
    it.each(
        [
            {
                shape: 'room members but no overlay next hop',
                sessions: ['a', 'b', 'c'],
                frozen: undefined,
                nextHopPeerIds: [],
                verdict: { kind: 'unroutable', reason: 'no-route' }
            },
            {
                shape: 'a frozen audience that has since left the room',
                sessions: ['a'],
                frozen: ['b', 'c'],
                nextHopPeerIds: [],
                verdict: { kind: 'unroutable', reason: 'no-route' }
            },
            {
                shape: 'an origin alone in its room',
                sessions: ['a'],
                frozen: undefined,
                nextHopPeerIds: [],
                verdict: { kind: 'admitted' }
            },
            {
                shape: 'a room with next hops',
                sessions: ['a', 'b', 'c'],
                frozen: undefined,
                nextHopPeerIds: ['b', 'c'],
                verdict: { kind: 'admitted' }
            }
        ] as const
    )('settles $verdict.kind for $shape', async ({ sessions, frozen, nextHopPeerIds, verdict }) => {
        const fixture = createRtcOriginOverlayFixture({ snapshot: createOriginSnapshot(sessions, 5), nextHopPeerIds });
        const original = createOriginReceiverMulticast(`verdict-${sessions.length}-${nextHopPeerIds.length}`);
        const message = frozen === undefined
            ? original
            : toALFrozenMulticastMessage(original, { recipientPeerIds: frozen, snapshotVersion: 4 });

        const admitted = await enqueueAndDrain(fixture.manager, message);

        expect(admitted.verdict).toMatchObject(verdict);
    });
});

interface ChildAckInput {
    readonly msgId: string;
    readonly fromPeerId: string;
    readonly toPeerId: string;
    readonly status: ALAckStatus;
}

/** A leaf's own ACK, signed by the room key every fixture session registers. */
async function createChildAck(input: ChildAckInput): Promise<ALMessage> {
    const signed = await signTestALReceiptControl(ROOM_PUBLICATION_CRYPTO, {
        type: 'ack',
        payload: toTestALAckPayload({
            ackedMsgId: input.msgId,
            fromPeerId: input.fromPeerId,
            toPeerId: input.toPeerId,
            originPeerId: 'a',
            logicalRecipientPeerId: input.fromPeerId,
            carrier: 'rtc',
            status: input.status,
            observedAtEpochMs: Date.now()
        })
    });
    return toLeafControlMessage(signed, `ack-${input.fromPeerId}-${input.status}`);
}

function isAck(message: ALMessage): boolean {
    return parseALControlMessage(message)?.type === 'ack';
}

function readAckTuples(messages: readonly ALMessage[]): readonly (readonly [string, string])[] {
    return messages.flatMap((message) => {
        const control = parseALControlMessage(message);
        return control?.type === 'ack' ? [[control.payload.logicalRecipientPeerId, control.payload.status] as const] : [];
    });
}

/** The crypto whose `call`-th signature WebCrypto refuses; every other call is the crypto's own. */
function toSignFailingOnCall(crypto: AvailablePublicationCrypto, call: number): AvailablePublicationCrypto {
    let calls = 0;
    const sign: SubtleCrypto['sign'] = async (algorithm, key, data) => {
        calls++;
        if (calls === call) {
            throw new Error('The signature was refused');
        }
        return await crypto.subtle.sign(algorithm, key, data);
    };
    const subtle = new Proxy(crypto.subtle, {
        get(target, property) {
            if (property === 'sign') {
                return sign;
            }
            const member = Reflect.get(target, property);
            return typeof member === 'function' ? member.bind(target) : member;
        }
    });
    return { ...crypto, subtle };
}

interface RelayTerminalChain {
    readonly chain: RelayChain;
    readonly origin: RtcOriginOverlayFixture;
    readonly relay: RtcRelayOverlayFixture;
    readonly leaf: RtcRelayOverlayFixture;
    readonly message: ALMessage;
}

/**
 * The chain `a` -> `r` -> `c`, each session with its own key, whose relay `r` signs its `accepted` first and has its
 * second signature, the terminal ACK it ends its hop with after `c`'s `delivered`, refused.
 */
async function createRelayTerminalChain(resourceId: string): Promise<RelayTerminalChain> {
    const chain = await createRelayChain(['a', 'r', 'c'], {});
    const origin = createRtcOriginOverlayFixture({ snapshot: chain.snapshot, nextHopPeerIds: ['r'], publicationCrypto: chain.keys.a });
    const relay = createRtcRelayOverlayFixture({
        selfPeerId: 'r',
        snapshot: chain.snapshot,
        neighbourPeerIds: ['a', 'c'],
        publicationCrypto: toSignFailingOnCall(chain.keys.r!, 2)
    });
    const leaf = createRtcRelayOverlayFixture({
        selfPeerId: 'c',
        snapshot: chain.snapshot,
        neighbourPeerIds: ['r'],
        publicationCrypto: chain.keys.c
    });
    const message = createOriginReceiverMulticast(resourceId);
    await enqueueAndDrain(origin.manager, message);
    await relay.receive(origin.channels.r!.sent[0]!, 'a');
    await leaf.receive((await relay.readSent('c'))[0]!, 'r');
    for (const ack of (await leaf.readSent('r')).filter(isAck)) {
        await relay.receive(ack, 'c');
    }
    return { chain, origin, relay, leaf, message };
}

function readOwnTerminals(acks: readonly ALMessage[], peerId: string): readonly ALMessage[] {
    return acks.filter((ack) => readAckTuples([ack])[0]?.join() === `${peerId},subtree-complete`);
}

type LeafControlKind = 'delivered' | 'accepted' | 'not-subscribed' | 'before-entry' | 'gap';

interface ForwardingChain {
    readonly chain: RelayChain;
    readonly origin: RtcOriginOverlayFixture;
    readonly relay: RtcRelayOverlayFixture;
    readonly message: ALMessage;
}

/** The chain `a` -> `r` -> `c`, each session with its own key, whose relay `r` holds the row that waits on `c`. */
async function createForwardingChain(resourceId: string): Promise<ForwardingChain> {
    const chain = await createRelayChain(['a', 'r', 'c'], {});
    const origin = createRtcOriginOverlayFixture({ snapshot: chain.snapshot, nextHopPeerIds: ['r'], publicationCrypto: chain.keys.a });
    const relay = createRtcRelayOverlayFixture({
        selfPeerId: 'r',
        snapshot: chain.snapshot,
        neighbourPeerIds: ['a', 'c'],
        publicationCrypto: chain.keys.r
    });
    const message = createOriginReceiverMulticast(resourceId);
    await enqueueAndDrain(origin.manager, message);
    await relay.receive(origin.channels.r!.sent[0]!, 'a');
    return { chain, origin, relay, message };
}

/**
 * The origin's verdict on each forwarded control and the receipt row it leaves. The proof verifies for every kind; the
 * gap names a track this unordered send has none of, so its ordering hints alone refuse it.
 */
const FORWARDED_AT_ORIGIN = {
    delivered: { admitted: { kind: 'committed' }, acked: ['c'], outside: [] },
    accepted: { admitted: { kind: 'committed' }, acked: ['c'], outside: [] },
    'not-subscribed': { admitted: { kind: 'committed' }, acked: [], outside: ['c'] },
    'before-entry': { admitted: { kind: 'committed' }, acked: [], outside: ['c'] },
    gap: {
        admitted: { kind: 'rejected', reason: 'AL repair ordering hints do not match the retained outbound message' },
        acked: [],
        outside: []
    }
} as const;

/** The leaf's own time, which no hop above it restamps. */
const LEAF_OBSERVED_AT_MS = Date.parse('2025-12-31T23:59:58Z');

function toLeafAckPayload(msgId: string, status: ALAckStatus) {
    return toTestALAckPayload({
        ackedMsgId: msgId,
        fromPeerId: 'c',
        toPeerId: 'r',
        originPeerId: 'a',
        status,
        observedAtEpochMs: LEAF_OBSERVED_AT_MS
    });
}

function toLeafControl(kind: LeafControlKind, msgId: string) {
    if (kind === 'delivered' || kind === 'accepted') {
        return { type: 'ack', payload: toLeafAckPayload(msgId, kind) } as const;
    }
    return {
        type: 'nack',
        payload: toTestALNackPayload({
            msgId,
            fromPeerId: 'c',
            toPeerId: 'r',
            // The refused message's sender, never the relay the NACK is addressed to.
            originPeerId: 'a',
            reason: kind,
            observedAtEpochMs: LEAF_OBSERVED_AT_MS,
            ...(kind === 'gap' ? { orderingKey: 'feed:a:1', expectedSeq: 2, missingRanges: [{ from: 2, to: 2 }] } : {})
        })
    } as const;
}

function toLeafControlMessage(
    control: Awaited<ReturnType<typeof signTestALReceiptControl>>,
    msgId = `leaf-${control.type}`
): ALMessage {
    const id = { v: 4, msgId, senderId: control.payload.fromPeerId, ts: Date.now(), traceId: 'trace-forwarded' } as const;
    return control.type === 'ack' ? newALAckControlMessage(id, control.payload) : newALNackControlMessage(id, control.payload);
}

function toControlSubject(message: ALMessage): string | undefined {
    const control = parseALControlMessage(message);
    return control?.type === 'ack' || control?.type === 'nack' ? control.payload.logicalRecipientPeerId : undefined;
}

interface RefusedRetryInput {
    readonly mode: ALReceiptMode;
    /** The next hops the origin plans through, less any its retry excludes; `b` and `c` are the frozen recipients. */
    readonly nextHopPeerIds: readonly string[];
    readonly failedPeerIds: readonly string[];
    readonly refusedPeerIds: readonly string[];
}

interface RefusedRetry {
    readonly nextHopPeerIds: readonly (string | undefined)[];
    /** How often the retry read the layouts in force. */
    readonly routingReads: number;
}

/** The next hops an ACK-timeout retry of origin `a`'s frozen send addresses, with no accepted layout to route by. */
function planRefusedRetry(input: RefusedRetryInput): RefusedRetry {
    const frozen = ['b', 'c'];
    let routingReads = 0;
    const plan = planRtcFailedPeerRepair({
        msg: { ...createOriginReceiverMulticast('refused-retry'), targets: toOriginFrozenTargets(frozen, 1) },
        request: {
            trigger: 'ack-timeout',
            repair: { enabled: true, algo: 'retransmit', maxAttempts: RETRY_BUDGET },
            failedPeerIds: input.failedPeerIds,
            refusedPeerIds: input.refusedPeerIds,
            completedHopPeerIds: [],
            missingRanges: []
        },
        selfPeerId: 'a',
        readRepairRouting: () => {
            routingReads += 1;
            return { adjacency: undefined, layouts: { overlayNextHopsBySessionId: undefined } };
        },
        planOutgoingMessage: (msg) => {
            const visited = msg.diagnostics?.visitedPeerIds ?? [];
            const hops = input.nextHopPeerIds.filter((peerId) => !visited.includes(peerId));
            return {
                msg,
                dropReasonCode: undefined,
                lane: 'volatile',
                preparedMessages: hops.map((peerId) => toALOutboundTransportMessage({ ...msg, forwarding: { ...msg.forwarding, nextHopPeerIds: [peerId] } })),
                ackTracking: {
                    enabled: true,
                    timeoutMs: ACK_TIMEOUT_MS,
                    maxAttempts: RETRY_BUDGET,
                    expectedPeerIds: input.mode === 'receiver' ? frozen : hops,
                    nextHopPeerIds: hops,
                    mode: input.mode
                }
            };
        },
        isRepairTargetAdmitted: () => true
    });
    return {
        nextHopPeerIds: plan?.preparedMessages.map((prepared) => prepared.forwarding?.nextHopPeerIds?.[0]) ?? [],
        routingReads
    };
}

interface OverlapRetryInput {
    /** The hops of the origin `a`'s re-plan; each copy names them all visited, as the planner stamps a dispatch. */
    readonly dispatchHopPeerIds: readonly string[];
    readonly frozen: readonly string[];
    readonly refusedPeerIds: readonly string[];
    readonly completedHopPeerIds: readonly string[];
    readonly accepted: SessionNextHops;
    /** The replaced layout in force; undefined when it carries no adjacency, its neighbours then read from `accepted`. */
    readonly replaced: SessionNextHops | undefined;
    /** The recipients the re-plan states each hop's copy serves. */
    readonly servedByHop: SessionNextHops;
}

interface OverlapRetry {
    readonly copies: readonly { readonly hopPeerId: string | undefined; readonly visitedPeerIds: readonly string[] | undefined; }[];
    readonly servedRecipientPeerIds: readonly (readonly string[])[] | undefined;
}

/** The receiver retry of `a`'s frozen send for its one missing recipient `c`, over both layouts in force. */
function planOverlapRetry(input: OverlapRetryInput): OverlapRetry {
    const plan = planRtcFailedPeerRepair({
        msg: { ...createOriginReceiverMulticast('overlap-retry'), targets: toOriginFrozenTargets(input.frozen, 1) },
        request: {
            trigger: 'ack-timeout',
            repair: { enabled: true, algo: 'retransmit', maxAttempts: RETRY_BUDGET },
            failedPeerIds: ['c'],
            refusedPeerIds: input.refusedPeerIds,
            completedHopPeerIds: input.completedHopPeerIds,
            missingRanges: []
        },
        selfPeerId: 'a',
        readRepairRouting: () => ({
            adjacency: { selfPeerId: 'a', nextHopsBySessionId: input.accepted },
            layouts: toOverlapLayouts(input)
        }),
        planOutgoingMessage: (msg) => toOverlapReplan(msg, input),
        isRepairTargetAdmitted: () => true
    });
    return {
        copies: plan?.preparedMessages.map((prepared) => ({
            hopPeerId: prepared.forwarding?.nextHopPeerIds?.[0],
            visitedPeerIds: prepared.diagnostics?.visitedPeerIds
        })) ?? [],
        servedRecipientPeerIds: plan?.servedRecipientPeerIds
    };
}

function toOverlapLayouts(input: OverlapRetryInput): RtcLayoutsInForce {
    return {
        overlayNextHopsBySessionId: input.accepted,
        previousOverlayLayout: {
            neighborPeerIds: (input.replaced ?? input.accepted).a!,
            nextHopsBySessionId: input.replaced
        }
    };
}

function toOverlapReplan(msg: ALMessage, input: OverlapRetryInput): ALOutboundDispatchPlan<ALOutboundTransportMessage> {
    const hops = input.dispatchHopPeerIds;
    return {
        msg,
        dropReasonCode: undefined,
        lane: 'volatile',
        preparedMessages: hops.map((peerId) =>
            toALOutboundTransportMessage({
                ...msg,
                forwarding: { ...msg.forwarding, nextHopPeerIds: [peerId] },
                diagnostics: { ...msg.diagnostics, visitedPeerIds: ['a', ...hops] }
            })
        ),
        servedRecipientPeerIds: hops.map((peerId) => input.servedByHop[peerId] ?? []),
        ackTracking: {
            enabled: true,
            timeoutMs: ACK_TIMEOUT_MS,
            maxAttempts: RETRY_BUDGET,
            expectedPeerIds: input.frozen,
            nextHopPeerIds: hops,
            mode: 'receiver'
        }
    };
}
