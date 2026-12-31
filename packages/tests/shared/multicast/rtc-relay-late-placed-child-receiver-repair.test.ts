import 'fake-indexeddb/auto';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { createDefaultIndexedDbALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundRuntimeDiagnosticsEvent } from '@shared/alm/outbound/al-outbound-message-runtime.ts';

import {
    acceptMeshLayout,
    createLatePlacedUMesh,
    createLayoutMesh,
    exchangeInto,
    LATE_PLACED_U_SESSION_IDS,
    readCarryingEdges,
    readCopyCountTo,
    toOpenEdgePeerIds,
    toPromotedLayout,
    U_BELOW_B,
    WHOLE_EXCHANGE,
    type LayoutMesh,
    type SessionNextHops,
    type TransportCopy
} from './rtc-layout-mesh-fixture.ts';
import { createOriginSnapshot, ORIGIN_ROOM, toOriginDirectedSnapshot, useFakeClock } from './rtc-origin-overlay-fixture.ts';

/**
 * D1118 under a logical (`receiver` or `leader`) receipt at a relay: `b` forwarded a copy to `c` alone while its layout left the frozen
 * recipient `u` unplaced, and its relay row completed with `c`. Once a layout places `u` below `b`, the origin's resend
 * of that message (an ordered gap repair, or the receipt's ack-timeout retry) reaches `b` again, and `b` must pass it
 * down to `u`, since `u` is in the message's frozen audience.
 */

/** Inside each send's 30 s deadline, and past the receipt's retry budget. */
const SETTLE_MS = 15_000;

/** Inside the message's 30 s lifetime after `SETTLE_MS`, and past the relay receipt's ack-timeout. */
const RETRIED_FORWARD_SETTLE_MS = 10_000;

const B_LEAF: SessionNextHops = { a: ['b', 'c', 'd'], b: ['a'], c: ['a'], d: ['a'] };
const U_BELOW_LEAF_B: SessionNextHops = { ...B_LEAF, b: ['a', 'u'], u: ['b'] };
const U_BESIDE_LEAF_B: SessionNextHops = { ...B_LEAF, a: ['b', 'c', 'd', 'u'], u: ['a'] };
const LEAF_B_BELOW_D: SessionNextHops = { a: ['c', 'd'], b: ['d'], c: ['a'], d: ['a', 'b'] };
const C_BELOW_B: SessionNextHops = { a: ['b', 'd'], b: ['a', 'c'], c: ['b'], d: ['a'] };
const U_BELOW_C: SessionNextHops = { ...C_BELOW_B, c: ['b', 'u'], u: ['c'] };
const B_BELOW_D: SessionNextHops = { a: ['d'], b: ['d', 'c'], c: ['b'], d: ['a', 'b'] };
const U_BELOW_REPARENTED_B: SessionNextHops = { a: ['b', 'd'], b: ['a', 'c', 'u'], c: ['b'], d: ['a'], u: ['b'] };

describe('a logically receipted recipient a newer layout places below a relay that already forwarded the message', () => {
    useFakeClock();

    it('gets the ordered sequences it missed while unplaced repaired in order through the relay', async () => {
        const mesh = createLatePlacedUMesh(createOriginSnapshot(LATE_PLACED_U_SESSION_IDS, 4));
        const sent: TransportCopy[] = [];
        const first = await send(mesh, createReceiverSend(1, true), sent);
        const second = await send(mesh, createReceiverSend(2, true), sent);

        await placeU(mesh, sent);
        const thirdSentAtMs = Date.now();
        const third = await send(mesh, createReceiverSend(3, true), sent);
        const deliveredAtMs = await exchangeUntilDelivered(mesh, 3, sent);

        expect(mesh.peers.get('u')!.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
        expect(readCopyCountTo(sent, 'd', [first, second, third])).toBe(0);
        // Under `none` the same repair takes 600 ms through one NACK; `receiver` adds the origin's resend hop at most.
        expect(deliveredAtMs - thirdSentAtMs).toBeLessThanOrEqual(1_000);
    }, 60_000);

    it('gets the origin\'s ack-timeout retry through the relay, and the receipt completes with it confirmed', async () => {
        await expectAckTimeoutRetryReachesU(createLatePlacedUMesh(createOriginSnapshot(LATE_PLACED_U_SESSION_IDS, 4)));
    }, 60_000);

    it('gets the origin\'s ack-timeout retry through a relay that keeps its inbound rows in IndexedDB', async () => {
        // fake-indexeddb schedules its requests on `setImmediate`: left real, they complete while the exchange awaits them.
        const now = Date.now();
        vi.useRealTimers();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
        vi.setSystemTime(now);
        const dbName = `relay-b-${crypto.randomUUID()}`;
        onTestFinished(() => deleteIndexedDbDatabase(dbName));
        const relayStores = createDefaultIndexedDbALInboundRuntimeStores({ dbName });
        await expectAckTimeoutRetryReachesU(
            createLatePlacedUMesh(createOriginSnapshot(LATE_PLACED_U_SESSION_IDS, 4), { b: relayStores })
        );
    }, 60_000);

    it(
        'pin: after the relay\'s retried forward to the late-placed hop, a retried forward through the child its ended record expected is still refused',
        async () => {
            const mesh = createLatePlacedUMesh(createOriginSnapshot(LATE_PLACED_U_SESSION_IDS, 4));
            const relayCopy = await expectAckTimeoutRetryReachesU(mesh);
            await expectRetriedForwardRefused(mesh, relayCopy, ['c']);
            await expectRetriedForwardRefused(mesh, relayCopy, ['c', 'u']);
        },
        60_000
    );

    it('pin: a child the relay already forwarded to and never heard from gets no copy on the parent\'s resend after the relay\'s receipt ended', async () => {
        await expectResendAfterRelayEndRefused(false);
    }, 60_000);

    it('pin: the parent\'s resend through that child and a late-placed hop is refused whole, to both', async () => {
        await expectResendAfterRelayEndRefused(true);
    }, 60_000);

    it(
        'gets the relay\'s retried forward to it alone after the relay\'s receipt ended exhausted, and the relay\'s kept receipt row stays as it ended',
        async () => {
            const mesh = withoutEdgesFrom(createLatePlacedUMesh(createOriginSnapshot(LATE_PLACED_U_SESSION_IDS, 4)), 'c');
            const sent: TransportCopy[] = [];
            const message = await send(mesh, createReceiverSend(1, false), sent);
            const relay = mesh.peers.get('b')!;
            await exchangeInto(mesh, { totalMs: SETTLE_MS, stepMs: 50, carried: sent });
            expect(relay.outboundSettlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([
                expect.objectContaining({ msgId: message.id.msgId, unconfirmedPeerIds: ['c'] })
            ]);
            const receipt = { originPeerId: 'a', msgId: message.id.msgId };
            const keptReceipt = await relay.readOutboundReceipt(receipt);
            expect(keptReceipt, 'the relay keeps its ended receipt row').toBeDefined();
            await placeU(mesh, sent);

            const admitted = sent.findLast((copy) => copy.fromPeerId === 'a' && copy.toPeerId === 'b' && copy.message.id.msgId === message.id.msgId)!;
            await relay.forwardRetriedCopy({ msg: admitted.message, fromPeerId: 'a', toPeerIds: ['u'], attemptIdentity: 'late-retry-u' });
            await exchangeInto(mesh, { totalMs: RETRIED_FORWARD_SETTLE_MS, stepMs: 50, carried: sent });

            expect(mesh.peers.get('u')!.delivered.map((delivered) => delivered.id.msgId)).toEqual([message.id.msgId]);
            expect(await relay.readOutboundReceipt(receipt), 'the relay\'s kept receipt row').toEqual(keptReceipt);
            expect(relay.outboundSettlements.filter((settlement) => settlement.kind === 'receipt-exhausted'), 'no new ack-timeout ends it again')
                .toHaveLength(1);
            expect((await relay.readOutboundMessage(message.id.msgId))?.ended, 'the relay\'s sent row stays ended').toBe(true);
        },
        60_000
    );

    it(
        'gets a group-leader room send the relay admitted before its own layout placed it, the leader, below it, and the receipt completes with it confirmed',
        async () => {
            const mesh = createLatePlacedUMesh(toOriginDirectedSnapshot(createOriginSnapshot(LATE_PLACED_U_SESSION_IDS, 4), 'u', Date.now()));
            const sent: TransportCopy[] = [];
            await placeU(mesh, sent, ['a', 'c', 'd', 'u']);
            const message = await send(mesh, createLeaderSend(), sent);

            expect(readCarryingEdges(sent, message, WHOLE_EXCHANGE)).toEqual(['a>b']);
            await placeU(mesh, sent, ['b']);
            await exchangeUntilDelivered(mesh, 1, sent);

            expect(mesh.peers.get('u')!.delivered.map((delivered) => delivered.id.msgId)).toEqual([message.id.msgId]);
            expect(['b', 'c', 'd'].flatMap((peerId) => mesh.peers.get(peerId)!.delivered)).toEqual([]);
            expect(readCopyCountTo(sent, 'd', [message])).toBe(0);
            expect(mesh.origin.settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([]);
            expect(mesh.origin.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1))
                .toMatchObject({ complete: true, confirmedRecipientPeerIds: ['u'], unconfirmedRecipientPeerIds: [] });
            // Pin: the relay kept no forward record, so its retried forward tracks its own receipt toward `u`.
            expect(mesh.peers.get('b')!.outboundSettlements.filter((settlement) => settlement.kind === 'acknowledgement'))
                .toEqual([expect.objectContaining({ msgId: message.id.msgId, complete: true, confirmedHopPeerIds: ['u'] })]);
        },
        60_000
    );

    it('gets the origin\'s first resend through a counted leaf a newer layout places it below, and the receipt completes', async () => {
        const mesh = createReplannedMesh(B_LEAF, U_BELOW_LEAF_B);
        const sent: TransportCopy[] = [];
        const message = await send(mesh, createReceiverSend(1, false, ['b', 'c', 'd', 'u']), sent);
        expect(readCarryingEdges(sent, message, WHOLE_EXCHANGE)).toEqual(['a>b', 'a>c', 'a>d']);

        acceptLayoutEverywhere(mesh, U_BELOW_LEAF_B);
        await exchangeUntilDelivered(mesh, 1, sent);

        expectDeliveredOnFirstResend(mesh, sent, message, ['b', 'c', 'd', 'u']);
    }, 60_000);

    // Stated limit (D1218): the relay's stored first copy names `u`, once its sibling, visited, so its retried forward reaches nobody.
    it('pin: a member that lost its own first copy and moves below a former sibling is not served, and the receipt exhausts', async () => {
        const mesh = withoutEdge(createReplannedMesh(U_BESIDE_LEAF_B, U_BELOW_LEAF_B), 'a', 'u');
        const sent: TransportCopy[] = [];
        const message = await send(mesh, createReceiverSend(1, false, ['b', 'c', 'd', 'u']), sent);

        mesh.origin.ready.peerIds = ['b', 'c', 'd'];
        acceptLayoutEverywhere(mesh, U_BELOW_LEAF_B);
        await exchangeInto(mesh, { totalMs: SETTLE_MS, stepMs: 50, carried: sent });

        expect(readCopyCountTo(sent, 'b', [message]), 'the origin resends to the relay').toBeGreaterThan(1);
        expect(readCopyCountTo(sent, 'u', [message])).toBe(0);
        expect(mesh.origin.settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([
            expect.objectContaining({ msgId: message.id.msgId, unconfirmedPeerIds: ['u'] })
        ]);
    }, 60_000);

    it('gets the origin\'s first resend through a counted leaf that copy also gives a new parent', async () => {
        const mesh = createReplannedMesh(LEAF_B_BELOW_D, U_BELOW_LEAF_B);
        const sent: TransportCopy[] = [];
        const message = await send(mesh, createReceiverSend(1, false, ['b', 'c', 'd', 'u']), sent);
        expect(readCarryingEdges(sent, message, WHOLE_EXCHANGE)).toEqual(['a>c', 'a>d', 'd>b']);

        acceptLayoutEverywhere(mesh, U_BELOW_LEAF_B);
        await exchangeUntilDelivered(mesh, 1, sent);

        expectDeliveredOnFirstResend(mesh, sent, message, ['b', 'c', 'd', 'u']);
    }, 60_000);

    it('a late-placed recipient whose answers are all lost gets no more copies than a child placed in time, and delivers once', async () => {
        const latePlaced = await countCopiesToSilentU(B_LEAF);
        const placedInTime = await countCopiesToSilentU(U_BELOW_LEAF_B);

        expect(latePlaced.delivered).toBe(1);
        expect(latePlaced.copies).toBeGreaterThan(1);
        expect(latePlaced.copies).toBeLessThanOrEqual(placedInTime.copies);
    }, 60_000);

    // Stated limit (D1161): no hop is late-placed at `b`, whose child `c` already confirmed, so `b` passes the resend to nobody.
    it('pin: a recipient placed below a relay\'s confirmed child gets no resend, and the receipt exhausts', async () => {
        const mesh = createReplannedMesh(C_BELOW_B, U_BELOW_C);
        const sent: TransportCopy[] = [];
        const message = await send(mesh, createReceiverSend(1, false, ['b', 'c', 'd', 'u']), sent);

        acceptLayoutEverywhere(mesh, U_BELOW_C);
        await exchangeInto(mesh, { totalMs: SETTLE_MS, stepMs: 50, carried: sent });

        expect(readCarryingEdges(sent, message, WHOLE_EXCHANGE)).toEqual(['a>b', 'a>d', 'b>c']);
        expect(readCopyCountTo(sent, 'b', [message]), 'the origin resends to the relay').toBeGreaterThan(1);
        expect(readCopyCountTo(sent, 'c', [message]), 'the relay passes no resend on').toBe(1);
        expect(mesh.origin.settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([
            expect.objectContaining({ msgId: message.id.msgId, unconfirmedPeerIds: ['u'] })
        ]);
    }, 60_000);

    // What that limit costs in confirmations: the resend goes no further than `b`, which repeats every one it holds.
    it('pin: each resend that stops at the relay brings the origin the confirmations it already has, and none it lacks', async () => {
        const mesh = createReplannedMesh(C_BELOW_B, U_BELOW_C);
        const sent: TransportCopy[] = [];
        const message = await send(mesh, createReceiverSend(1, false, ['b', 'c', 'd', 'u']), sent);
        acceptLayoutEverywhere(mesh, U_BELOW_C);
        const answers: TransportCopy[] = [];
        await exchangeInto(mesh, { totalMs: SETTLE_MS, stepMs: 50, carried: answers });

        expect(new Set(readConfirmedToOrigin(sent, message)), 'before the first resend').toEqual(new Set(['b', 'c', 'd']));
        expect(readCopyCountTo(answers, 'b', [message]), 'resends').toBe(3);
        expect(readConfirmedToOrigin(answers, message).toSorted()).toEqual(['b', 'b', 'b', 'c', 'c', 'c']);
    }, 60_000);

    it('gets the origin\'s first resend although that copy also makes the origin the relay\'s new parent', async () => {
        const mesh = createReplannedMesh(B_BELOW_D, U_BELOW_REPARENTED_B);
        const sent: TransportCopy[] = [];
        const message = await send(mesh, createReceiverSend(1, false), sent);
        expect(readCarryingEdges(sent, message, WHOLE_EXCHANGE)).toEqual(['a>d', 'd>b', 'b>c']);

        acceptLayoutEverywhere(mesh, U_BELOW_REPARENTED_B);
        await exchangeUntilDelivered(mesh, 1, sent);

        expectDeliveredOnFirstResend(mesh, sent, message, ['c', 'u']);
    }, 60_000);
});

/** A mesh on `initialTree`, with every edge of `replannedTree` open too. */
function createReplannedMesh(initialTree: SessionNextHops, replannedTree: SessionNextHops): LayoutMesh {
    return createLayoutMesh({
        snapshot: createOriginSnapshot(LATE_PLACED_U_SESSION_IDS, 4),
        initialTree,
        sessionIds: LATE_PLACED_U_SESSION_IDS,
        openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, [initialTree, replannedTree]),
        copyBudget: 400
    });
}

function acceptLayoutEverywhere(mesh: LayoutMesh, tree: SessionNextHops): void {
    for (const sessionId of LATE_PLACED_U_SESSION_IDS) {
        acceptMeshLayout(mesh, sessionId, toPromotedLayout(tree));
    }
}

/** `u` delivered once, from the one copy `b` passed down on the origin's first resend, and the receipt confirmed everyone. */
function expectDeliveredOnFirstResend(
    mesh: LayoutMesh,
    sent: readonly TransportCopy[],
    message: ALMessage,
    recipientPeerIds: readonly string[]
): void {
    const isCopyTo = (copy: TransportCopy, fromPeerId: string, toPeerId: string) =>
        copy.fromPeerId === fromPeerId && copy.toPeerId === toPeerId && copy.message.id.msgId === message.id.msgId;
    const firstResend = sent.filter((copy) => isCopyTo(copy, 'a', 'b') && copy.carriedAtMs > sent[0]!.carriedAtMs + 1_000);

    expect(firstResend, 'the origin resends to the relay once').toHaveLength(1);
    expect(sent.filter((copy) => isCopyTo(copy, 'b', 'u')), 'the relay passes one copy down').toHaveLength(1);
    expect(mesh.peers.get('u')!.delivered.map((delivered) => delivered.id.msgId)).toEqual([message.id.msgId]);
    expect(mesh.origin.settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([]);
    expect(mesh.origin.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1))
        .toMatchObject({ complete: true, confirmedRecipientPeerIds: recipientPeerIds, unconfirmedRecipientPeerIds: [] });
}

/** The data copies `u` receives below `b`, and its deliveries, when none of its answers ever leaves it. */
async function countCopiesToSilentU(initialTree: SessionNextHops): Promise<Readonly<{ copies: number; delivered: number; }>> {
    const mesh = withoutEdgesFrom(createReplannedMesh(initialTree, U_BELOW_LEAF_B), 'u');
    const sent: TransportCopy[] = [];
    const message = await send(mesh, createReceiverSend(1, false, ['b', 'c', 'd', 'u']), sent);
    acceptLayoutEverywhere(mesh, U_BELOW_LEAF_B);
    await exchangeInto(mesh, { totalMs: SETTLE_MS, stepMs: 50, carried: sent });
    return { copies: readCopyCountTo(sent, 'u', [message]), delivered: mesh.peers.get('u')!.delivered.length };
}

/**
 * Sends one unordered receiver message while `u` is unplaced, places `u` below `b`, and expects the origin's one
 * ack-timeout retry to reach `u` through `b` and the receipt to complete with both recipients confirmed; returns the
 * last copy `b` received from its parent.
 */
async function expectAckTimeoutRetryReachesU(mesh: LayoutMesh): Promise<ALMessage> {
    const sent: TransportCopy[] = [];
    const message = await send(mesh, createReceiverSend(1, false), sent);

    expect(readCarryingEdges(sent, message, WHOLE_EXCHANGE)).toEqual(['a>b', 'b>c']);
    await placeU(mesh, sent);
    await exchangeUntilDelivered(mesh, 1, sent);

    expect(mesh.peers.get('u')!.delivered.map((delivered) => delivered.id.msgId)).toEqual([message.id.msgId]);
    expect(readCarryingEdges(sent, message, WHOLE_EXCHANGE)).toEqual(['a>b', 'b>c', 'b>u']);
    expect(readCopyCountTo(sent, 'd', [message])).toBe(0);
    expect(mesh.origin.settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([]);
    expect(mesh.origin.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1))
        .toMatchObject({ complete: true, confirmedRecipientPeerIds: ['c', 'u'], unconfirmedRecipientPeerIds: [] });
    // Pin: the relay's second terminal ACK reaches the origin after the receipt completed and changes nothing.
    expect(readCopyCountTo(sent, 'b', [message])).toBe(2);
    expect(readRelayTerminalAckOutcomes(mesh, sent, message)).toEqual(['committed', 'rejected']);
    await expectRelayForwardStaysEnded(mesh, message);
    return sent.findLast((copy) => copy.fromPeerId === 'a' && copy.toPeerId === 'b' && copy.message.id.msgId === message.id.msgId)!
        .message;
}

/**
 * The relay's retried forward of `message`, as its parent's copy, through `toPeerIds` is refused `message-ended` and
 * sends no copy, since its ended forward record already expected a hop among them (D686).
 */
async function expectRetriedForwardRefused(mesh: LayoutMesh, message: ALMessage, toPeerIds: readonly string[]): Promise<void> {
    const relay = mesh.peers.get('b')!;
    const fromMs = Date.now();
    const refusalsBefore = readRelayForwardRefusals(mesh).length;
    const sent: TransportCopy[] = [];
    await relay.forwardRetriedCopy({ msg: message, fromPeerId: 'a', toPeerIds, attemptIdentity: `late-retry-${toPeerIds.join('-')}` });
    await exchangeInto(mesh, { totalMs: 200, stepMs: 50, carried: sent });

    expect(readCarryingEdges(sent, message, { fromMs, untilMs: Number.POSITIVE_INFINITY }), toPeerIds.join(',')).toEqual([]);
    expect(readRelayForwardRefusals(mesh).slice(refusalsBefore), toPeerIds.join(',')).toEqual([
        expect.objectContaining({ msgId: message.id.msgId, outcome: 'skipped', reason: 'message-ended' })
    ]);
}

function readRelayForwardRefusals(mesh: LayoutMesh): readonly ALOutboundRuntimeDiagnosticsEvent[] {
    return mesh.peers.get('b')!.outboundDiagnostics.filter((event) => event.kind === 'relay-forward-not-enqueued');
}

/** The relay's retried forward sent the copy only: no receipt row, so no timeout and no receipt the relay settles. */
async function expectRelayForwardStaysEnded(mesh: LayoutMesh, message: ALMessage): Promise<void> {
    const relay = mesh.peers.get('b')!;
    expect(relay.outboundSettlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toEqual([]);
    expect(await relay.readOutboundReceipt({ originPeerId: 'a', msgId: message.id.msgId })).toBeUndefined();
    expect((await relay.readOutboundMessage(message.id.msgId))?.ended, 'the relay\'s sent row stays ended').toBe(true);
}

/**
 * `c` receives but its edge back to `b` is closed, so its ACK never arrives and `b`'s receipt ends exhausted with `c`
 * unconfirmed; the parent's next resend reaches `b` after that, with `u` placed below `b` first when `placesU`. The
 * relay's retried forward is refused `message-ended` (D686), and no copy leaves it (D1126).
 */
async function expectResendAfterRelayEndRefused(placesU: boolean): Promise<void> {
    const mesh = withoutEdgesFrom(createLatePlacedUMesh(createOriginSnapshot(LATE_PLACED_U_SESSION_IDS, 4)), 'c');
    const sent: TransportCopy[] = [];
    const message = await send(mesh, createReceiverSend(1, false), sent);
    const relay = mesh.peers.get('b')!;
    await exchangeInto(mesh, { totalMs: SETTLE_MS, stepMs: 50, carried: sent });
    const relayEnd = relay.outboundSettlements.find((settlement) => settlement.kind === 'receipt-exhausted');
    expect(relayEnd).toMatchObject({ msgId: message.id.msgId, unconfirmedPeerIds: ['c'] });
    if (placesU) {
        await placeU(mesh, sent);
    }

    // The origin's own retries stop with its receipt at about the same time; a resend arriving now is the parent's next one.
    const resend = sent.findLast((copy) => copy.fromPeerId === 'a' && copy.message.id.msgId === message.id.msgId)!;
    await relay.receive(resend.message, 'a');
    await exchangeInto(mesh, { totalMs: 200, stepMs: 50, carried: sent });

    expect(readCarryingEdges(sent, message, { fromMs: relayEnd!.atMs, untilMs: Number.POSITIVE_INFINITY })).toEqual([]);
    expect(relay.outboundDiagnostics.filter((event) => event.kind === 'relay-forward-not-enqueued')).toEqual([
        expect.objectContaining({ msgId: message.id.msgId, outcome: 'skipped', reason: 'message-ended' })
    ]);
}

/** `mesh` with every frame `sessionId` sends left on its channel, never carried. */
function withoutEdgesFrom(mesh: LayoutMesh, sessionId: string): LayoutMesh {
    const edges = new Map([...mesh.edges].map(([fromPeerId, toPeerIds]) => [fromPeerId, fromPeerId === sessionId ? [] : toPeerIds]));
    return { ...mesh, edges };
}

/** `mesh` with every frame from `fromPeerId` to `toPeerId` left on its channel, never carried. */
function withoutEdge(mesh: LayoutMesh, fromPeerId: string, toPeerId: string): LayoutMesh {
    const open = mesh.edges.get(fromPeerId)!.filter((peerId) => peerId !== toPeerId);
    return { ...mesh, edges: new Map([...mesh.edges, [fromPeerId, open]]) };
}

function deleteIndexedDbDatabase(dbName: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const deletion = indexedDB.deleteDatabase(dbName);
        deletion.onsuccess = () => resolve();
        deletion.onerror = () => reject(deletion.error);
        deletion.onblocked = () => reject(new Error('The relay test database deletion is blocked'));
    });
}

async function placeU(mesh: LayoutMesh, sent: TransportCopy[], sessionIds = LATE_PLACED_U_SESSION_IDS): Promise<void> {
    for (const sessionId of sessionIds) {
        acceptMeshLayout(mesh, sessionId, toPromotedLayout(U_BELOW_B));
    }
    await exchangeInto(mesh, { totalMs: 200, stepMs: 50, carried: sent });
}

async function send(mesh: LayoutMesh, message: ALMessage, sent: TransportCopy[]): Promise<ALMessage> {
    const admitted = await mesh.origin.manager.enqueueLegIfAbsent(message, 'hold');
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    await exchangeInto(mesh, { totalMs: 200, stepMs: 50, carried: sent });
    return admitted.message;
}

/**
 * Exchanges until `u` delivered `count` messages, then on to the end of the settle window so every receipt settles;
 * returns the clock when `u` delivered the last of them.
 */
async function exchangeUntilDelivered(mesh: LayoutMesh, count: number, sent: TransportCopy[]): Promise<number> {
    const u = mesh.peers.get('u')!;
    const settleUntilMs = Date.now() + SETTLE_MS;
    let deliveredAtMs = Number.POSITIVE_INFINITY;
    while (Date.now() < settleUntilMs) {
        await exchangeInto(mesh, { totalMs: 50, stepMs: 50, carried: sent });
        if (u.delivered.length >= count && deliveredAtMs === Number.POSITIVE_INFINITY) {
            deliveredAtMs = Date.now();
        }
    }
    return deliveredAtMs;
}

/** Whom each confirmation of `message` that reached the origin names, in the order carried: one entry a confirmation. */
function readConfirmedToOrigin(carried: readonly TransportCopy[], message: ALMessage): readonly string[] {
    return carried.flatMap((copy) => {
        const control = copy.toPeerId === 'a' ? parseALControlMessage(copy.message) : undefined;
        return control?.type === 'ack' && control.payload.ackedMsgId === message.id.msgId ? [control.payload.logicalRecipientPeerId] : [];
    });
}

/** The origin's admission outcome of each terminal ACK the relay `b` sent it for `message`, in the order carried. */
function readRelayTerminalAckOutcomes(mesh: LayoutMesh, sent: readonly TransportCopy[], message: ALMessage): readonly string[] {
    const terminalAckIds = sent.flatMap((copy) => {
        const control = copy.fromPeerId === 'b' && copy.toPeerId === 'a' ? parseALControlMessage(copy.message) : undefined;
        return control?.type === 'ack' && control.payload.ackedMsgId === message.id.msgId &&
                control.payload.logicalRecipientPeerId === 'b' && control.payload.status === 'subtree-complete'
            ? [copy.message.id.msgId]
            : [];
    });
    return terminalAckIds.flatMap((controlMsgId) =>
        mesh.origin.diagnostics.flatMap((event) => event.kind === 'control-admission' && event.msgId === controlMsgId ? [event.outcome] : [])
    );
}

function createReceiverSend(seq: number, ordered: boolean, recipientPeerIds: readonly string[] = ['c', 'u']): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: `feed-${seq}`, contextId: ORIGIN_ROOM.groupId },
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { seq },
        options: {
            ack: 'all-logical-recipients',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            traceId: `trace-feed-${seq}`,
            groupRef: ORIGIN_ROOM,
            recipientPeerIds,
            ...(ordered ? { ordering: { orderingKey: 'feed', seq } } : {})
        }
    });
}

function createLeaderSend(): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: 'leader-1', contextId: ORIGIN_ROOM.groupId },
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: {},
        options: {
            ack: 'group-leader',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            traceId: 'trace-leader-1',
            groupRef: ORIGIN_ROOM
        }
    });
}
