import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isALServerControlMessage } from '@shared/al-contracts/al-control-type-ids.ts';
import {
    decodeALControlMessage,
    type ALPeerControlMessage,
    type ALPendingAckSnapshot
} from '@shared/al-contracts/al-control.ts';
import type { ALOutboundControlAdmissionResult } from '@shared/alm/outbound/control/read-al-outbound-recipient-proof.ts';

import { drainUntil } from '../advance-until.ts';
import {
    toAcceptedLayout,
    toPromotedLayout,
    type SessionNextHops
} from './rtc-layout-mesh-fixture.ts';
import { createOriginOverlay } from './rtc-origin-overlay-fixture.ts';
import { deliverEach, publishOrderedFromOrigin, readOrderingPositions } from './rtc-relay-chain-test-support.ts';
import {
    acceptAtOrigin,
    acceptEachAtOrigin,
    advanceChainBy,
    createGapChain,
    drainChainUntilQuiet,
    forwardTrack,
    passDown,
    readAdmissionOutcomes,
    readChainLinks,
    readOriginUnconfirmed,
    receiveAtLeaf,
    repairThroughRelay,
    type GapChain
} from './rtc-relay-gap-chain-fixture.ts';
import {
    findGapNack,
    readGapNack,
    readGapNackMessage,
    readGapRequestNumber,
    readLeafControls,
    readLeafTrackKey,
    readOwnAcks,
    readRelayedNacks,
    readRelayUpwardControls,
    toGapNack
} from './rtc-relay-gap-nack-fixture.ts';
import type { RtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';

import { verifyTestALReceiptControl } from '../../al-control-test-payloads.ts';

/** The chain's layout: the leaf `c` hangs below the relay `r`. */
const RELAYED_LEAF: SessionNextHops = { a: ['r'], r: ['a', 'c'], c: ['r'] };

/** The layout a reshape promotes: the leaf `c` hangs directly below the origin `a`. */
const DIRECT_LEAF: SessionNextHops = { a: ['r', 'c'], r: ['a'], c: ['a'] };

/** The chain's layout with a second relay `b` in the room, which carries nothing of the track. */
const RELAYED_LEAF_BESIDE_B: SessionNextHops = { a: ['r', 'b'], r: ['a', 'c'], b: ['a'], c: ['r'] };

/** The layout a reshape promotes: the leaf `c` hangs below the relay `b`, which never carried the track. */
const LEAF_BELOW_B: SessionNextHops = { a: ['r', 'b'], r: ['a'], b: ['a', 'c'], c: ['b'] };

/** `b` relays the track to a second subscriber `d`, and the leaf `c` hangs below `r`. */
const LEAF_BESIDE_CARRYING_B: SessionNextHops = { a: ['r', 'b'], r: ['a', 'c'], b: ['a', 'd'], c: ['r'], d: ['b'] };

/** The layout a reshape promotes: the leaf `c` hangs below `b`, which already carries the track to `d`. */
const LEAF_BELOW_CARRYING_B: SessionNextHops = { a: ['r', 'b'], r: ['a'], b: ['a', 'c', 'd'], c: ['b'], d: ['b'] };

/** `r` carries the track to the leaf `c` and to `b`, which relays it to a second subscriber `d`. */
const LEAF_AND_CARRYING_B_BELOW_R: SessionNextHops = { a: ['r'], r: ['a', 'c', 'b'], b: ['r', 'd'], c: ['r'], d: ['b'] };

/** The layout a reshape promotes once `r` leaves: `b` hangs below the origin and carries the leaf `c` beside `d`. */
const LEAF_BELOW_CARRYING_B_WITHOUT_R: SessionNextHops = { a: ['b'], b: ['a', 'c', 'd'], c: ['b'], d: ['b'] };

/** `r` carries the track to `b`, which relays it to the leaf `c` and to a second subscriber `d`. */
const LEAF_BELOW_B_BELOW_R: SessionNextHops = { a: ['r'], r: ['a', 'b'], b: ['r', 'c', 'd'], c: ['b'], d: ['b'] };

/** `r` carries the track to `b`, which relays it to the leaf `c`; `u`, beside `r` below the origin, carries nothing. */
const B_BELOW_R_BESIDE_U: SessionNextHops = { a: ['r', 'u'], r: ['a', 'b'], u: ['a'], b: ['r', 'c'], c: ['b'] };

/** The layout a reshape promotes: `b` and its leaf `c` hang below `u`, which never carried the track. */
const B_BELOW_U: SessionNextHops = { a: ['r', 'u'], r: ['a'], u: ['a', 'b'], b: ['u', 'c'], c: ['b'] };

/** The origin carries the track to `r`, which carries it to the leaf `c`, and to `b`, which carries it through `u` to `d`. */
const TWO_BRANCHES_BELOW_A: SessionNextHops = { a: ['r', 'b'], r: ['a', 'c'], b: ['a', 'u'], u: ['b', 'd'], c: ['r'], d: ['u'] };

/**
 * Three layouts `r`, `u` and `b` hold apart: `r` names `u` its upstream peer, `u` names `b`, and `b` names `r`, and each
 * names its predecessor its child. No relay's predecessor is the peer the track arrived from.
 */
const RELAY_CYCLE_VIEWS: Readonly<Record<'r' | 'b' | 'u', SessionNextHops>> = {
    r: { a: ['u'], u: ['a', 'r', 'd'], r: ['u', 'c', 'b'], c: ['r'], b: ['r'], d: ['u'] },
    u: { a: ['b'], b: ['a', 'u'], u: ['b', 'r', 'd'], r: ['u', 'c'], c: ['r'], d: ['u'] },
    b: { a: ['r'], r: ['a', 'b', 'c'], b: ['r', 'u'], u: ['b', 'd'], c: ['r'], d: ['u'] }
};

/** The track runs down one line, `a`, `r`, `b`, `u`, `y` and the leaf `c`. */
const LINE_BELOW_R: SessionNextHops = { a: ['r'], r: ['a', 'b'], b: ['r', 'u'], u: ['b', 'y'], y: ['u', 'c'], c: ['y'] };

/** The layout `b` and `y` promote once `r` leaves: `y` below the origin, `b` below `y`, and `u` below `b`. */
const B_BELOW_Y: SessionNextHops = { a: ['y'], y: ['a', 'b', 'c'], b: ['y', 'u'], u: ['b'], c: ['y'] };

/** A layout `y` alone holds: `u` below the origin, `y` below `u`, and `b` and the leaf `c` below `y`. */
const B_BELOW_Y_BELOW_U: SessionNextHops = { a: ['u'], u: ['a', 'y'], y: ['u', 'b', 'c'], b: ['y'], c: ['y'] };

/** The relay hops a leaf grants its gap NACK in a chain room of six live sessions: one fewer. */
const SIX_SESSION_RELAY_HOPS = 5;

describe('a renewal of a gap below a relay after a reshape (6d)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('after a reshape that links the leaf to the origin, a renewal asks the origin and is served', async () => {
        // The leaf's edge to `a` is already open, as early dial leaves an edge the next layout adds.
        const gap = await createGapChain({
            ack: 'none',
            leaf: { neighbourPeerIds: ['r', 'a'], initialOverlay: createOriginOverlay(RELAYED_LEAF.c!, RELAYED_LEAF) }
        });
        await forwardTrack(gap, [1, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        const firstReport = await readLeafControls(gap);

        // The leaf's edge to `r` stays open and its replaced layout is still forwarded over: a direct link to the
        // origin still wins, since the origin, now the leaf's own neighbour, sends `r` no copy for it.
        promoteDirectLeafLayout(gap);
        await advanceChainBy(gap, 2_000);
        const toNewParent = await gap.leaf.readSent('a');
        const renewal = toNewParent.find((control) => readGapRequestNumber(control, 'c') === 2);
        const outcomes = await acceptEachAtOrigin(gap, toNewParent);
        const servedToLeaf = gap.chain.origin.channels.c!.sent;
        await deliverEach(servedToLeaf, gap.leaf, 'a');
        await drainUntil(() => gap.leaf.delivered.length >= gap.frames.length);

        expect(readGapRequests(firstReport)).toEqual([['nack', 1, 'r']]);
        expect(readGapRequests(await gap.leaf.readSent('r'))).toEqual([['nack', 1, 'r']]);
        expect(readGapRequests(toNewParent)).toEqual([['nack', 2, 'a']]);
        expect(renewal === undefined ? undefined : outcomes.get(renewal)).toBe('committed');
        expect(servedToLeaf.map((copy) => copy.ordering?.seq)).toEqual([2]);
        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
    });

    it('a leaf whose signature fails asks unsigned: the origin refuses its relay\'s forward and serves its renewal over a direct link (ruling 19)', async () => {
        const gap = await createGapChain({
            ack: 'none',
            leaf: { neighbourPeerIds: ['r', 'a'], initialOverlay: createOriginOverlay(RELAYED_LEAF.c!, RELAYED_LEAF) },
            leafSigning: 'refused'
        });
        await forwardTrack(gap, [1, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        const firstReport = await readLeafControls(gap);
        await deliverEach(firstReport, gap.relay, 'c');
        const relayed = await acceptAtOrigin(gap, await readRelayUpwardControls(gap));

        promoteDirectLeafLayout(gap);
        await advanceChainBy(gap, 2_000);
        const toOrigin = await gap.leaf.readSent('a');
        const renewal = toOrigin.find((control) => readGapRequestNumber(control, 'c') === 2);
        const outcomes = await acceptEachAtOrigin(gap, toOrigin);
        await deliverEach(gap.chain.origin.channels.c!.sent, gap.leaf, 'a');
        await drainUntil(() => gap.leaf.delivered.length >= gap.frames.length);

        expect(readGapNack(firstReport).payload.proof).toBeNull();
        expect(relayed.get('gap')).toBe('rejected');
        expect(renewal === undefined ? undefined : readGapNack([renewal]).payload.proof).toBeNull();
        expect(renewal === undefined ? undefined : outcomes.get(renewal)).toBe('committed');
        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
    });

    // The missing send asks for no receipt, so no receipt timer of the origin's retries it (D1101, amended).
    it('a counted leaf whose signature fails reports a gap below a receipted copy by an unsigned request, and its renewal is served over a direct link', async () => {
        const gap = await createGapChain({
            ack: 'receiver',
            ackBySeq: { 2: 'none' },
            leaf: { neighbourPeerIds: ['r', 'a'], initialOverlay: createOriginOverlay(RELAYED_LEAF.c!, RELAYED_LEAF) },
            leafSigning: 'refused'
        });
        await forwardTrack(gap, [1, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        await drainUntil(async () => readGapRequests(await gap.leaf.readSent('r')).length > 0);
        const firstReport = await gap.leaf.readSent('r');

        promoteDirectLeafLayout(gap);
        await advanceChainBy(gap, 2_000);
        const toOrigin = await gap.leaf.readSent('a');
        const outcomes = await acceptEachAtOrigin(gap, toOrigin);
        await deliverEach(gap.chain.origin.channels.c!.sent, gap.leaf, 'a');
        await drainUntil(() => gap.leaf.delivered.length >= gap.frames.length);

        expect(readGapRequests(firstReport)).toEqual([['repair', 1, 'r']]);
        expect(readGapRequests(toOrigin)).toEqual([['repair', 2, 'a']]);
        expect(toOrigin.map((control) => outcomes.get(control))).toContain('committed');
        // The receipted 1 and 3 go again only because the receipt the leaf could not sign never counted it.
        expect(gap.chain.origin.channels.c!.sent.map((copy) => copy.ordering?.seq)).toEqual([1, 3, 2]);
        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
    });

    // Ruling "Next arrival restarts (Recommended)": once the chain ended, the next arrival reports the gap again.
    it('after the old relay dropped all four requests, the first arrival over the new route reports the gap again and it is repaired there', async () => {
        const gap = await createGapChain({
            ack: 'none',
            leaf: { neighbourPeerIds: ['r', 'a'], initialOverlay: createOriginOverlay(RELAYED_LEAF.c!, RELAYED_LEAF) }
        });
        await forwardTrack(gap, [1, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        await readLeafControls(gap);
        // Nothing the leaf sends `r` from here on reaches anybody: every request dies on the old route.
        await advanceChainBy(gap, 11_000);
        const toOldRelay = await gap.leaf.readSent('r');

        promoteDirectLeafLayout(gap);
        const next = await publishOrderedFromOrigin({ origin: gap.chain.origin, seq: 4, ack: 'none', reliability: 'at-least-once', nextHopPeerId: 'c' });
        await gap.leaf.receive(next, 'a');
        await drainUntil(async () => readGapRequests(await gap.leaf.readSent('a')).length > 0);
        const toOrigin = await gap.leaf.readSent('a');
        const outcomes = await acceptEachAtOrigin(gap, toOrigin);
        const repairs = gap.chain.origin.channels.c!.sent.filter((copy) => copy.ordering?.seq === 2);
        await deliverEach(repairs, gap.leaf, 'a');
        await drainUntil(() => gap.leaf.delivered.length >= 4);

        expect(readGapRequests(toOldRelay)).toEqual([['nack', 1, 'r'], ['nack', 2, 'r'], ['nack', 3, 'r'], ['nack', 4, 'r']]);
        expect(readGapRequests(toOrigin)).toEqual([['nack', 1, 'a']]);
        expect(toOrigin.map((control) => outcomes.get(control))).toContain('committed');
        expect(repairs).toHaveLength(1);
        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3, 4]);
    });

    it('during the overlap the old relay still routes to the leaf: the renewal goes to it and is served', async () => {
        const gap = await createReshapeOntoSecondRelay('none');
        await forwardTrack(gap, [1, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        await readLeafControls(gap);
        const links = await readChainLinks(gap);

        promoteLayout(gap, LEAF_BELOW_B, [gap.leaf, gap.relay, gap.secondRelay!]);
        await advanceChainBy(gap, 2_000);
        const toOldRelay = (await gap.leaf.readSent('r')).slice(links.leafToRelay);
        await deliverEach(toOldRelay, gap.relay, 'c');
        await drainUntil(async () => (await gap.relay.readSent('a')).length > links.relayToOrigin);
        const outcomes = await acceptEachAtOrigin(gap, (await gap.relay.readSent('a')).slice(links.relayToOrigin));
        await repairThroughRelay(gap);

        expect(readGapRequests(toOldRelay)).toEqual([['nack', 2, 'r']]);
        expect(readGapRequests(await gap.leaf.readSent('b'))).toEqual([]);
        expect([...outcomes.values()]).toContain('committed');
        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
    });

    it.each(['receiver', 'none'] as const)(
        'after a reshape onto a relay that never carried the track, a %s track\'s renewal is relayed by it and served through it',
        async (ack) => {
            const gap = await createReshapeOntoSecondRelay(ack);
            await forwardTrack(gap, [1, 3]);
            await receiveAtLeaf(gap, [1, 3]);
            await readLeafControls(gap);
            const secondRelay = gap.secondRelay!;

            promoteLayout(gap, LEAF_BELOW_B, [gap.leaf, gap.relay, secondRelay]);
            await gap.leaf.closeEdge('r');
            // The origin's edge to `b` opens only as the relayed NACK arrives: it has sent `b` nothing of the track.
            gap.chain.origin.ready.peerIds = ['r'];
            await advanceChainBy(gap, 2_000);
            const toSecondRelay = await gap.leaf.readSent('b');
            await deliverEach(toSecondRelay, secondRelay, 'c');
            await drainUntil(async () => findGapNack(await secondRelay.readSent('a')) !== undefined);
            const relayed = await secondRelay.readSent('a');
            gap.chain.origin.ready.peerIds = LEAF_BELOW_B.a!;
            const outcomes = await acceptEachAtOrigin(gap, relayed);
            await drainUntil(() => (gap.chain.origin.channels.b?.sent.length ?? 0) > 0);
            await deliverEach(gap.chain.origin.channels.b!.sent, secondRelay, 'a');
            await drainUntil(async () => (await secondRelay.readSent('c')).length > 0);
            await deliverEach(await secondRelay.readSent('c'), gap.leaf, 'b');
            await drainUntil(() => gap.leaf.delivered.length >= gap.frames.length);

            expect(readGapRequests(toSecondRelay)).toEqual([['nack', 2, 'b']]);
            expect(readRelayedNacks(await secondRelay.readSentControls('a'))).toEqual([
                { control: ['nack', 'c', 'gap'], orderingKey: readLeafTrackKey(gap), missingRanges: '2-2' }
            ]);
            expect(outcomes.get(relayed.find((control) => findGapNack([control]) !== undefined)!)).toBe('committed');
            expect(gap.chain.origin.channels.b!.sent.map((copy) => copy.ordering?.seq)).toEqual([2]);
            expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
            if (ack === 'receiver') {
                // The origin's receipt retries reach the leaf through `b` now, and the leaf confirms what it delivered.
                await advanceChainBy(gap, 2_000);
                await deliverEach(gap.chain.origin.channels.b!.sent.slice(1), secondRelay, 'a');
                await drainUntil(async () => (await secondRelay.readSent('c')).length > 1);
                await deliverEach((await secondRelay.readSent('c')).slice(1), gap.leaf, 'b');
                await confirmThroughRelays(gap);
                // Every sequence the leaf delivered is confirmed by the leaf, and no receipt is left owing it. A relay's
                // hop-end that follows states the hop it completed, the receipt's classes unchanged, and no fact repeats the
                // one before it.
                for (const frame of gap.frames) {
                    const acknowledgements = gap.chain.origin.settlements.filter((settlement) =>
                        settlement.kind === 'acknowledgement' && settlement.msgId === frame.id.msgId
                    );
                    expect(acknowledgements[0]).toMatchObject({ confirmedRecipientPeerIds: ['c'], complete: true });
                    expect(acknowledgements.map((settlement) => settlement.kind === 'acknowledgement' && settlement.confirmedRecipientPeerIds))
                        .toEqual(acknowledgements.map(() => ['c']));
                    expect(acknowledgements.map((settlement) => settlement.kind === 'acknowledgement' && settlement.complete))
                        .toEqual(acknowledgements.map(() => true));
                    const contents = acknowledgements.map(({ traceId: _traceId, ...content }) => JSON.stringify(content));
                    expect(contents.filter((content, index) => index > 0 && content === contents[index - 1])).toEqual([]);
                    expect(await readOriginUnconfirmed(gap, frame)).toBeUndefined();
                }
            }
        }
    );

    it('refuses at the relay that never carried the track a gap NACK from a peer that is not its child in its layout', async () => {
        const gap = await createReshapeOntoSecondRelay('none', ['a', 'c', 'r']);
        await forwardTrack(gap, [1, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        const secondRelay = gap.secondRelay!;
        promoteLayout(gap, LEAF_BELOW_B, [gap.leaf, gap.relay, secondRelay]);

        await secondRelay.receive(
            await toGapNack(gap, { fromPeerId: 'r', logicalRecipientPeerId: 'r', revealing: gap.frames[2]!, toPeerId: 'b' }),
            'r'
        );
        await drainUntil(() => false, 20);

        expect(readAdmissionOutcomes(secondRelay, 'leaf-gap-r')).toEqual([['not-handled', 'control']]);
        expect(await secondRelay.readSentControls('a')).toEqual([]);
    });

    it('an origin that plans no repair to the relay that never carried the track refuses the NACK it relays', async () => {
        const gap = await createReshapeOntoSecondRelay('none');
        await forwardTrack(gap, [1, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        await readLeafControls(gap);
        const secondRelay = gap.secondRelay!;
        promoteLayout(gap, LEAF_BELOW_B, [gap.leaf, gap.relay, secondRelay]);
        // The origin's edge to `b` is not open: it can plan no repair to `b`.
        gap.chain.origin.ready.peerIds = ['r'];
        await gap.leaf.closeEdge('r');

        await advanceChainBy(gap, 2_000);
        await deliverEach(await gap.leaf.readSent('b'), secondRelay, 'c');
        await drainUntil(async () => findGapNack(await secondRelay.readSent('a')) !== undefined);
        const outcomes = await acceptEachAtOrigin(gap, await secondRelay.readSent('a'));

        expect([...outcomes.values()]).toContain('not-handled');
        expect([...outcomes.values()]).not.toContain('committed');
        expect(gap.chain.origin.channels.b!.sent).toEqual([]);
    });

    it('once the replaced layout is no longer forwarded over, the renewal goes to the new parent', async () => {
        // The leaf admits its replaced layout's copies for 4 s and asks over that layout for the first 2 s.
        const gap = await createReshapeOntoSecondRelay('none', ['a', 'c'], 4_000);
        await forwardTrack(gap, [1, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        await readLeafControls(gap);
        const links = await readChainLinks(gap);

        promoteLayout(gap, LEAF_BELOW_B, [gap.leaf, gap.relay, gap.secondRelay!]);
        await advanceChainBy(gap, 4_600);

        expect(readGapRequests((await gap.leaf.readSent('r')).slice(links.leafToRelay))).toEqual([['nack', 2, 'r']]);
        expect(readGapRequests(await gap.leaf.readSent('b'))).toEqual([['nack', 3, 'b']]);
    });

    it('delivers the copy it buffered from the old relay when its gap closes after the overlap of that relay\'s layout ended', async () => {
        // The leaf admits its replaced layout's copies for 4 s; the gap closes through `b` 4.6 s after the reshape.
        const gap = await createReshapeOntoSecondRelay('none', ['a', 'c'], 4_000);
        await forwardTrack(gap, [1, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        await readLeafControls(gap);

        promoteLayout(gap, LEAF_BELOW_B, [gap.leaf, gap.relay, gap.secondRelay!]);
        await advanceChainBy(gap, 4_600);
        await serveGapThroughSecondRelay(gap);

        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
    });

    it('delivers the copy it buffered from a relay that then left the room', async () => {
        const gap = await createReshapeOntoSecondRelay('none');
        await forwardTrack(gap, [1, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        await readLeafControls(gap);

        acceptRoomWithoutRelay(gap);
        await advanceChainBy(gap, 2_000);
        await serveGapThroughSecondRelay(gap);

        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
    });

    it('ends its bounded hold at the lowest copy it holds from a relay that then left the room, and delivers from there', async () => {
        // The leaf holds 2 and 3 from `r` behind the start 1, which never reaches it: its gap requests go nowhere.
        const gap = await createReshapeOntoSecondRelay('none');
        await forwardTrack(gap, [1, 2, 3]);
        await receiveAtLeaf(gap, [2, 3]);
        await readLeafControls(gap);

        acceptRoomWithoutRelay(gap);
        // The last renewal timer comes due 7 to 10.5 s after the gap was revealed.
        await advanceChainBy(gap, 11_000);

        expect(readOrderingPositions(gap.leaf)).toEqual([['entered', 2, 1]]);
        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([2, 3]);
    });

    it('does not deliver a copy it buffered that expired before its gap closed', async () => {
        const gap = await createGapChain({ ack: 'none', ttlMsBySeq: { 3: 2_000 } });
        await forwardTrack(gap, [1, 2, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        await readLeafControls(gap);

        await advanceChainBy(gap, 2_250);
        await receiveAtLeaf(gap, [2]);
        await advanceChainBy(gap, 1_000);

        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2]);
    });

    it('admits nothing from a peer that was never its neighbour: it neither closes the gap nor changes the copy it buffered', async () => {
        const gap = await createReshapeOntoSecondRelay('none');
        await forwardTrack(gap, [1, 2, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        await readLeafControls(gap);
        const [second, third] = toCopiesBySeq(await gap.relay.readSent('c'), [2, 3]);

        // `b` is a live member with an open channel to the leaf, and no neighbour of it in the leaf's accepted layout.
        await gap.leaf.receive(second, 'b');
        await gap.leaf.receive({ ...third, payload: { ...third.payload, resource: JSON.stringify({ text: 'changed by b' }) } }, 'b');
        await advanceChainBy(gap, 1_000);
        const whileRefused = gap.leaf.delivered.map((message) => message.ordering?.seq);
        await gap.leaf.receive(second, 'r');
        await drainUntil(() => gap.leaf.delivered.length >= gap.frames.length, 60);

        expect(whileRefused).toEqual([1]);
        expect(gap.leaf.delivered.map((message) => [message.ordering?.seq, JSON.parse(message.payload.resource).text]))
            .toEqual([[1, 'feed 1'], [2, 'feed 2'], [3, 'feed 3']]);
    });

    it('on a receipted track confirms the copy it buffered from the old relay only once it delivered it, and the origin counts the leaf', async () => {
        const gap = await createReshapeOntoSecondRelay('receiver', ['a', 'c'], 4_000);
        await forwardTrack(gap, [1, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        await readLeafControls(gap);
        const secondRelay = gap.secondRelay!;

        promoteLayout(gap, LEAF_BELOW_B, [gap.leaf, gap.relay, secondRelay]);
        await gap.leaf.closeEdge('r');
        await advanceChainBy(gap, 4_600);
        await serveGapThroughSecondRelay(gap);
        // The leaf's controls reach the origin through `b` before the origin's receipt runs out of retries (3, 2 s apart).
        await confirmThroughRelays(gap);
        // The origin's receipt retries still due reach the leaf through `b`, which answers each as a duplicate.
        const servedToRelay = gap.chain.origin.channels.b!.sent.length;
        const forwardedToLeaf = (await secondRelay.readSent('c')).length;
        await advanceChainBy(gap, 2_500);
        await deliverEach(gap.chain.origin.channels.b!.sent.slice(servedToRelay), secondRelay, 'a');
        await drainUntil(async () => (await secondRelay.readSent('c')).length > forwardedToLeaf, 60);
        await deliverEach((await secondRelay.readSent('c')).slice(forwardedToLeaf), gap.leaf, 'b');
        await drainChainUntilQuiet(gap);
        const third = gap.frames[2]!;
        const delivered = gap.leaf.delivered.map((message) => message.ordering?.seq);
        const leafAcksOfThird = readOwnAcks(
            [...await gap.leaf.readSentControls('b'), ...await gap.leaf.readSentControls('r')],
            third
        );

        expect(leafAcksOfThird.includes('delivered'), 'the leaf confirms the third send only once it delivered it')
            .toBe(delivered.includes(3));
        expect(gap.chain.origin.settlements).toContainEqual(
            expect.objectContaining({ kind: 'acknowledgement', msgId: third.id.msgId, confirmedRecipientPeerIds: ['c'] })
        );
        expect(delivered).toEqual([1, 2, 3]);
    });

    it('a new parent whose receipt row waits on another child passes the leaf\'s gap NACK upward, writing nothing', async () => {
        const gap = await createGapChain({
            ack: 'receiver',
            originLayout: LEAF_BESIDE_CARRYING_B,
            secondSubscriber: true,
            relayLayout: createOriginOverlay(LEAF_BESIDE_CARRYING_B.r!, LEAF_BESIDE_CARRYING_B),
            secondRelay: {
                neighbourPeerIds: ['a', 'd', 'c'],
                initialOverlay: createOriginOverlay(LEAF_BESIDE_CARRYING_B.b!, LEAF_BESIDE_CARRYING_B)
            },
            leaf: {
                neighbourPeerIds: ['r', 'b'],
                initialOverlay: createOriginOverlay(LEAF_BESIDE_CARRYING_B.c!, LEAF_BESIDE_CARRYING_B)
            }
        });
        const secondRelay = gap.secondRelay!;
        const revealing = gap.frames[2]!;
        await deliverEach(gap.chain.origin.channels.b!.sent, secondRelay, 'a');
        await drainUntil(async () => (await secondRelay.readSent('d')).length >= gap.frames.length);
        await forwardTrack(gap, [1, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        await readLeafControls(gap);
        const rowBefore = await secondRelay.readPendingAck({ msgId: revealing.id.msgId, fromPeerId: 'd' });

        promoteLayout(gap, LEAF_BELOW_CARRYING_B, [gap.leaf, gap.relay, secondRelay]);
        await gap.leaf.closeEdge('r');
        await advanceChainBy(gap, 2_000);
        const relayedBefore = (await secondRelay.readSent('a')).length;
        await deliverEach(await gap.leaf.readSent('b'), secondRelay, 'c');
        await drainUntil(async () => findGapNack((await secondRelay.readSent('a')).slice(relayedBefore)) !== undefined);
        const relayed = (await secondRelay.readSent('a')).slice(relayedBefore);
        const outcomes = await acceptEachAtOrigin(gap, relayed);

        expect(rowBefore).toMatchObject({ expectedFromPeerIds: ['d'] });
        expect(await secondRelay.readPendingAck({ msgId: revealing.id.msgId, fromPeerId: 'd' })).toEqual(rowBefore);
        expect(readRelayedNacks(toPeerControls(relayed))).toEqual([
            { control: ['nack', 'c', 'gap'], orderingKey: readLeafTrackKey(gap), missingRanges: '2-2' }
        ]);
        expect(outcomes.get(relayed.find((control) => findGapNack([control]) !== undefined)!)).toBe('committed');
    });

    it('a new parent whose row\'s parent has left passes the leaf\'s gap NACK to its current upstream peer', async () => {
        const { gap, rowBefore, relayed, outcomes } = await relayGapNackOfLeafAddedBelowB('receiver');

        expect(rowBefore).toMatchObject({ toPeerId: 'r', expectedFromPeerIds: ['d'] });
        expect(readRelayedNacks(toPeerControls(relayed))).toEqual([
            { control: ['nack', 'c', 'gap'], orderingKey: readLeafTrackKey(gap), missingRanges: '2-2' }
        ]);
        expect(outcomes.get(relayed.find((control) => findGapNack([control]) !== undefined)!)).toBe('committed');
    });

    it('an unreceipted relay passes the gap NACK of a child a reshape added to its current upstream peer', async () => {
        const { gap, rowBefore, relayed, outcomes } = await relayGapNackOfLeafAddedBelowB('none');

        expect(rowBefore).toBeUndefined();
        expect(readRelayedNacks(toPeerControls(relayed))).toEqual([
            { control: ['nack', 'c', 'gap'], orderingKey: readLeafTrackKey(gap), missingRanges: '2-2' }
        ]);
        expect(outcomes.get(relayed.find((control) => findGapNack([control]) !== undefined)!)).toBe('committed');
    });

    it('an unreceipted relay whose arrival peer has left passes its child\'s gap NACK to its current upstream peer', async () => {
        const { gap, relayed, outcomes } = await relayGapNackAfterArrivalPeerLeaves('none');

        expect(readRelayedNacks(toPeerControls(relayed))).toEqual([
            { control: ['nack', 'c', 'gap'], orderingKey: readLeafTrackKey(gap), missingRanges: '2-2' }
        ]);
        expect(outcomes.get(relayed.find((control) => findGapNack([control]) !== undefined)!)).toBe('committed');
    });

    it('a relay whose receipt row waits on the child and whose row\'s parent has left passes its gap NACK to its current upstream peer', async () => {
        const { gap, rowBefore, relayed, outcomes } = await relayGapNackAfterArrivalPeerLeaves('receiver');

        expect(rowBefore).toMatchObject({ toPeerId: 'r', expectedFromPeerIds: ['c', 'd'] });
        expect(readRelayedNacks(toPeerControls(relayed))).toEqual([
            { control: ['nack', 'c', 'gap'], orderingKey: readLeafTrackKey(gap), missingRanges: '2-2' }
        ]);
        expect(outcomes.get(relayed.find((control) => findGapNack([control]) !== undefined)!)).toBe('committed');
    });

    it.each(['receiver', 'none'] as const)(
        'a relay a reshape moves below a peer that never carried a %s track passes its child\'s gap NACK to that peer, which passes it on to the origin with the leaf\'s signature, a relay hop lower at each',
        async (ack) => {
            const { gap, rowBefore, passed } = await passGapNackOfRelayMovedBelowU(ack, 'keeps-r');
            const toOrigin = await passOnToOrigin(gap, gap.thirdRelay!, passed.u);
            const atOrigin = readGapNackMessage(toOrigin.relayed);

            expect(rowBefore).toEqual(ack === 'receiver' ? expect.objectContaining({ toPeerId: 'r', expectedFromPeerIds: ['c'] }) : undefined);
            expect(readRelayedNacks(toPeerControls(passed.r))).toEqual([]);
            expect(readRelayedNacks(toPeerControls(passed.u))).toEqual([
                { control: ['nack', 'c', 'gap'], orderingKey: readLeafTrackKey(gap), missingRanges: '2-2' }
            ]);
            // The room's five sessions grant 4, and `b` and `u` spend one each.
            expect(readGapNack([atOrigin]).payload).toMatchObject({ fromPeerId: 'u', relayHopsLeft: 2 });
            expect(await verifyTestALReceiptControl(gap.chain.keys.c!, atOrigin)).toBe(true);
            expect(toOrigin.outcomes.get(atOrigin)).toBe('committed');
        }
    );

    it('a relay whose parent has left passes its child\'s gap NACK to its current upstream peer, which passes it on to the origin', async () => {
        const { gap, passed } = await passGapNackOfRelayMovedBelowU('receiver', 'leaves-r');
        const toOrigin = await passOnToOrigin(gap, gap.thirdRelay!, passed.u);

        expect(readRelayedNacks(toPeerControls(passed.r))).toEqual([]);
        expect(readRelayedNacks(toPeerControls(passed.u))).toEqual([
            { control: ['nack', 'c', 'gap'], orderingKey: readLeafTrackKey(gap), missingRanges: '2-2' }
        ]);
        expect(toOrigin.outcomes.get(readGapNackMessage(toOrigin.relayed))).toBe('committed');
    });

    it('relays whose accepted layouts each name the next one their upstream peer pass a gap NACK round only as far as its relay hops reach (ruling 20)', async () => {
        const tree = TWO_BRANCHES_BELOW_A;
        const gap = await createGapChain({
            ack: 'none',
            originLayout: tree,
            secondSubscriber: true,
            relayChildPeerIds: ['b', 'u', 'c'],
            relayLayout: createOriginOverlay(tree.r!, tree),
            secondRelay: { neighbourPeerIds: ['a', 'r', 'u'], initialOverlay: createOriginOverlay(tree.b!, tree) },
            thirdRelay: { neighbourPeerIds: ['b', 'r', 'd'], initialOverlay: createOriginOverlay(tree.u!, tree) },
            leaf: { neighbourPeerIds: ['r'], initialOverlay: createOriginOverlay(tree.c!, tree) }
        });
        const relays = { r: gap.relay, b: gap.secondRelay!, u: gap.thirdRelay! };
        const neighbourPeerIds = { r: ['a', 'b', 'u', 'c'], b: ['a', 'r', 'u'], u: ['b', 'r', 'd'] };
        await forwardTrack(gap, [1, 3]);
        await deliverEach(gap.chain.origin.channels.b!.sent, relays.b, 'a');
        await drainUntil(async () => (await relays.b.readSent('u')).length >= gap.frames.length);
        await deliverEach(await relays.b.readSent('u'), relays.u, 'b');
        await drainUntil(async () => (await relays.u.readSent('d')).length >= gap.frames.length);
        for (const [peerId, relay] of Object.entries(relays)) {
            const view = toAcceptedLayout(gap.chain.snapshot, toPromotedLayout(RELAY_CYCLE_VIEWS[peerId as keyof typeof relays]), peerId);
            relay.acceptSnapshot(view.snapshot);
            relay.acceptOverlay(view.overlay);
        }
        await receiveAtLeaf(gap, [1, 3]);
        const leafControls = await readLeafControls(gap);
        await deliverEach(leafControls, gap.relay, 'c');

        await passBetweenRelays(relays, SIX_SESSION_RELAY_HOPS + 2);
        const passed = await readPassedGapNacks(relays, neighbourPeerIds);

        // The room's six sessions grant 5: `r` passes it to `u` with 4 left, `u` to `b` with 3, `b` to `r` with 2, `r` to
        // `u` with 1, `u` to `b` with none, and `b` drops it.
        expect(readGapNack(leafControls).payload.relayHopsLeft).toBe(SIX_SESSION_RELAY_HOPS);
        expect(passed).toEqual({ r: ['u', 'u'], b: ['r'], u: ['b', 'b'] });
        expect(countPassedGapNacks(passed)).toBeLessThanOrEqual(SIX_SESSION_RELAY_HOPS);
    });

    it('relays whose accepted layouts disagree once a relay\'s parent has left pass a gap NACK round only as far as its relay hops reach (ruling 20)', async () => {
        const { gap, relays, neighbourPeerIds } = await createLineBelowR({ yLinksOrigin: false });
        await passTrackDownToY(gap, relays);
        // `r` leaves; `b` and `y` promote a layout that hangs `b` below `y`, while `u` still holds `y` below it.
        promoteLayout(gap, B_BELOW_Y, [relays.b, relays.y]);
        await relays.b.closeEdge('r');
        // `y` has no edge to the origin, so it passes the leaf's report to the peer the message arrived from.
        const leafReport = await readLeafGapReport(gap, relays.y);
        await deliverEach(leafReport, relays.y, 'c');

        await passBetweenRelays(relays, SIX_SESSION_RELAY_HOPS + 2);
        const passed = await readPassedGapNacks(relays, neighbourPeerIds);

        // The room's six sessions grant 5: `y` passes it to `u` with 4 left, `u` to `b` with 3, `b` to `y` with 2, `y` to
        // `u` with 1, `u` to `b` with none, and `b` drops it.
        expect(readGapNack(leafReport).payload.relayHopsLeft).toBe(SIX_SESSION_RELAY_HOPS);
        expect(passed).toEqual({ b: ['y'], u: ['b', 'b'], y: ['u', 'u'] });
        expect(countPassedGapNacks(passed)).toBeLessThanOrEqual(SIX_SESSION_RELAY_HOPS);
    });

    it('a subscribing relay refuses its own gap NACK when disagreeing layouts bring it back to it (ruling 20)', async () => {
        const { gap, relays, neighbourPeerIds } = await createLineBelowR({ yLinksOrigin: false, thirdRelaySubscribes: true });
        await deliverEach(gap.frames, gap.relay, 'a');
        await passDown({ from: gap.relay, toPeerId: 'b', to: relays.b, fromPeerId: 'r', count: gap.frames.length });
        // Seq 2 is lost on `b→u`: `u`, which subscribes, reports the gap to `b`, the peer the track arrived from.
        await drainUntil(async () => (await relays.b.readSent('u')).length >= gap.frames.length);
        await deliverEach((await relays.b.readSent('u')).filter((copy) => copy.ordering?.seq !== 2), relays.u, 'b');
        await drainUntil(async () => findGapNack(await relays.u.readSent('b')) !== undefined);
        // `r` leaves; `b` hangs below `y`, `y` holds a layout that hangs it below `u`, and `u` keeps the line.
        promoteLayout(gap, B_BELOW_Y, [relays.b]);
        const atY = toAcceptedLayout(gap.chain.snapshot, toPromotedLayout(B_BELOW_Y_BELOW_U), 'y');
        relays.y.acceptSnapshot(atY.snapshot);
        relays.y.acceptOverlay(atY.overlay);
        await relays.b.closeEdge('r');
        const ownReport = readGapNackMessage(await relays.u.readSent('b'));

        await passBetweenRelays(relays, 4);

        expect(readGapNack([ownReport]).payload.logicalRecipientPeerId).toBe('u');
        expect(await readPassedGapNacks(relays, neighbourPeerIds)).toEqual({ b: ['y'], u: ['b'], y: ['u'] });
        // `u` refuses it, which reads as a control not handled at the runtime boundary, and passes nothing more on.
        expect(readAdmissionOutcomes(relays.u, readGapNackMessage(await relays.y.readSent('u')).id.msgId)).toEqual([['not-handled', 'control']]);
    });

    it('a relay whose presence lags behind its child grants the wire limit, so the relays above it pass the leaf\'s gap NACK to the origin', async () => {
        const { gap, relays } = await createLineBelowR({ yLinksOrigin: false });
        await passTrackDownToY(gap, relays);
        // `u`'s presence names the origin, the leaf and itself, but neither its child `y` nor the relays above it.
        const snapshot = gap.chain.snapshot;
        relays.u.acceptSnapshot({
            ...snapshot,
            group: { ...snapshot.group, snapshotVersion: snapshot.group.snapshotVersion + 10 },
            activeSessions: snapshot.activeSessions.filter((session) => ['a', 'u', 'c'].includes(session.sessionId))
        });
        const leafReport = await readLeafGapReport(gap, relays.y);
        await deliverEach(leafReport, relays.y, 'c');
        const passedUp = [[relays.y, 'y', relays.u, 'u'], [relays.u, 'u', relays.b, 'b'], [relays.b, 'b', gap.relay, 'r']] as const;
        for (const [from, fromPeerId, to, toPeerId] of passedUp) {
            await drainUntil(async () => findGapNack(await from.readSent(toPeerId)) !== undefined);
            await deliverEach(await from.readSent(toPeerId), to, fromPeerId);
        }
        await drainUntil(async () => findGapNack(await gap.relay.readSent('a')) !== undefined);
        const toOrigin = await gap.relay.readSent('a');
        const outcomes = await acceptEachAtOrigin(gap, toOrigin);

        // The room's six sessions grant 5; `y` passes it on with 4 left, `u`, which bounds nothing, with 3, `b` with 2 and `r` with 1.
        expect(readGapNack(await relays.u.readSent('b')).payload.relayHopsLeft).toBe(3);
        expect(readGapNack(toOrigin).payload).toMatchObject({ fromPeerId: 'r', logicalRecipientPeerId: 'c', relayHopsLeft: 1 });
        expect([...outcomes.values()]).toContain('committed');
    });

    it('after a reshape that stalled the leaf\'s gap NACK, a relay linked to the origin passes it there and the leaf recovers before any resync (ruling 20)', async () => {
        const { gap, relays } = await createLineBelowR({ yLinksOrigin: true });
        await deliverEach(gap.frames, gap.relay, 'a');
        await passDown({ from: gap.relay, toPeerId: 'b', to: relays.b, fromPeerId: 'r', count: gap.frames.length });
        await passDown({ from: relays.b, toPeerId: 'u', to: relays.u, fromPeerId: 'b', count: gap.frames.length });
        // Seq 2 is lost on `u→y`, so `y` never holds it.
        await drainUntil(async () => (await relays.u.readSent('y')).length >= gap.frames.length);
        await deliverEach((await relays.u.readSent('y')).filter((copy) => copy.ordering?.seq !== 2), relays.y, 'u');
        await drainUntil(async () => (await relays.y.readSent('c')).length >= 2);
        // `r` leaves; `b` and `y` promote a layout that hangs `y` below the origin, while `u` still holds the line.
        promoteLayout(gap, B_BELOW_Y, [relays.b, relays.y]);
        await relays.b.closeEdge('r');
        const leafReport = await readLeafGapReport(gap, relays.y);
        await deliverEach(leafReport, relays.y, 'c');
        await drainUntil(async () => findGapNack(await relays.y.readSent('a')) !== undefined);
        const toOrigin = await relays.y.readSent('a');
        const outcomes = await acceptEachAtOrigin(gap, toOrigin);
        await drainUntil(() => (gap.chain.origin.channels.y?.sent.length ?? 0) > 0);
        await deliverEach(gap.chain.origin.channels.y!.sent, relays.y, 'a');
        await drainUntil(async () => (await relays.y.readSent('c')).some((copy) => copy.ordering?.seq === 2));
        await deliverEach((await relays.y.readSent('c')).filter((copy) => copy.ordering?.seq === 2), gap.leaf, 'y');
        await drainUntil(() => gap.leaf.delivered.length >= gap.frames.length);

        expect(readGapNack(leafReport).payload.relayHopsLeft).toBe(SIX_SESSION_RELAY_HOPS);
        expect(readRelayedNacks(toPeerControls(toOrigin))).toEqual([
            { control: ['nack', 'c', 'gap'], orderingKey: readLeafTrackKey(gap), missingRanges: '2-2' }
        ]);
        expect(await readPassedGapNacks({ y: relays.y }, { y: ['u', 'b'] })).toEqual({ y: [] });
        expect(outcomes.get(readGapNackMessage(toOrigin))).toBe('committed');
        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
        expect(toPeerControls(await gap.leaf.readSent('y')).filter((control) => control.type === 'nack' && control.payload.reason === 'resync-required'))
            .toEqual([]);
    });
});

/** What `b` passed upward of the leaf's gap NACK, and the origin's answer to each. */
interface RelayedLeafGapNack {
    readonly gap: GapChain;
    /** `b`'s receipt row for the revealing message, read before the reshape; absent on an unreceipted track. */
    readonly rowBefore: ALPendingAckSnapshot | undefined;
    readonly relayed: readonly ALMessage[];
    readonly outcomes: ReadonlyMap<ALMessage, ALOutboundControlAdmissionResult['kind']>;
}

/**
 * `r` carries the track to the leaf and to `b`, which relays it to `d`; `r` then leaves, the reshape hangs `b` below
 * the origin and adds the leaf beside `d`, and the leaf's renewed gap NACK reaches `b`.
 */
async function relayGapNackOfLeafAddedBelowB(ack: 'none' | 'receiver'): Promise<RelayedLeafGapNack> {
    const gap = await createGapChain({
        ack,
        originLayout: LEAF_AND_CARRYING_B_BELOW_R,
        secondSubscriber: true,
        relayChildPeerIds: ['c', 'b'],
        relayLayout: createOriginOverlay(LEAF_AND_CARRYING_B_BELOW_R.r!, LEAF_AND_CARRYING_B_BELOW_R),
        secondRelay: {
            neighbourPeerIds: ['r', 'd', 'a', 'c'],
            initialOverlay: createOriginOverlay(LEAF_AND_CARRYING_B_BELOW_R.b!, LEAF_AND_CARRYING_B_BELOW_R)
        },
        leaf: {
            neighbourPeerIds: ['r', 'b'],
            initialOverlay: createOriginOverlay(LEAF_AND_CARRYING_B_BELOW_R.c!, LEAF_AND_CARRYING_B_BELOW_R)
        }
    });
    const secondRelay = gap.secondRelay!;
    const revealing = gap.frames[2]!;
    await forwardTrack(gap, [1, 2, 3]);
    await drainUntil(async () => (await gap.relay.readSent('b')).length >= gap.frames.length);
    await deliverEach(await gap.relay.readSent('b'), secondRelay, 'r');
    await drainUntil(async () => (await secondRelay.readSent('d')).length >= gap.frames.length);
    await receiveAtLeaf(gap, [1, 3]);
    await readLeafControls(gap);
    const rowBefore = await secondRelay.readPendingAck({ msgId: revealing.id.msgId, fromPeerId: 'd' });

    // `r` leaves: the reshape hangs `b` below the origin, and neither `b` nor the leaf keeps an edge to `r`.
    promoteLayout(gap, LEAF_BELOW_CARRYING_B_WITHOUT_R, [gap.leaf, secondRelay]);
    await gap.leaf.closeEdge('r');
    await secondRelay.closeEdge('r');
    await advanceChainBy(gap, 2_000);
    const relayedBefore = (await secondRelay.readSent('a')).length;
    await deliverEach(await gap.leaf.readSent('b'), secondRelay, 'c');
    await drainUntil(async () => findGapNack((await secondRelay.readSent('a')).slice(relayedBefore)) !== undefined);
    const relayed = (await secondRelay.readSent('a')).slice(relayedBefore);
    const outcomes = await acceptEachAtOrigin(gap, relayed);

    return { gap, rowBefore, relayed, outcomes };
}

/**
 * `r` carries the track to `b`, which relays it to the leaf and to `d`; `r` then leaves, the reshape hangs `b` below
 * the origin, and the leaf's gap NACK about the seq `b` lost on its way down reaches `b`.
 */
async function relayGapNackAfterArrivalPeerLeaves(ack: 'none' | 'receiver'): Promise<RelayedLeafGapNack> {
    const gap = await createGapChain({
        ack,
        originLayout: LEAF_BELOW_B_BELOW_R,
        secondSubscriber: true,
        relayChildPeerIds: ['b'],
        relayLayout: createOriginOverlay(LEAF_BELOW_B_BELOW_R.r!, LEAF_BELOW_B_BELOW_R),
        secondRelay: {
            neighbourPeerIds: ['r', 'c', 'd', 'a'],
            initialOverlay: createOriginOverlay(LEAF_BELOW_B_BELOW_R.b!, LEAF_BELOW_B_BELOW_R)
        },
        leaf: { neighbourPeerIds: ['b'], initialOverlay: createOriginOverlay(LEAF_BELOW_B_BELOW_R.c!, LEAF_BELOW_B_BELOW_R) }
    });
    const secondRelay = gap.secondRelay!;
    const revealing = gap.frames[2]!;
    await deliverEach(gap.frames, gap.relay, 'a');
    await drainUntil(async () => (await gap.relay.readSent('b')).length >= gap.frames.length);
    await deliverEach(await gap.relay.readSent('b'), secondRelay, 'r');
    await drainUntil(async () => (await secondRelay.readSent('c')).length >= gap.frames.length);

    const rowBefore = await secondRelay.readPendingAck({ msgId: revealing.id.msgId, fromPeerId: 'c' });

    // `r` leaves: the reshape hangs `b` below the origin, and `b` keeps no edge to `r`.
    promoteLayout(gap, LEAF_BELOW_CARRYING_B_WITHOUT_R, [gap.leaf, secondRelay]);
    await secondRelay.closeEdge('r');
    const toLeaf = await secondRelay.readSent('c');
    await deliverEach(toLeaf.filter((copy) => copy.ordering?.seq !== 2), gap.leaf, 'b');
    await drainUntil(async () => findGapNack(await gap.leaf.readSent('b')) !== undefined);
    const relayedBefore = (await secondRelay.readSent('a')).length;
    await deliverEach(await gap.leaf.readSent('b'), secondRelay, 'c');
    await drainUntil(async () => findGapNack((await secondRelay.readSent('a')).slice(relayedBefore)) !== undefined);
    const relayed = (await secondRelay.readSent('a')).slice(relayedBefore);
    const outcomes = await acceptEachAtOrigin(gap, relayed);

    return { gap, rowBefore, relayed, outcomes };
}

/** What `b` passed upward of the leaf's gap NACK, to each peer that might carry it on. */
interface PassedRelayGapNack {
    readonly gap: GapChain;
    /** `b`'s receipt row for the revealing message, read before the reshape; absent on an unreceipted track. */
    readonly rowBefore: ALPendingAckSnapshot | undefined;
    readonly passed: Readonly<Record<'r' | 'u', readonly ALMessage[]>>;
}

/**
 * `r` carries the track to the relay `b`, which carries it to the leaf; a reshape then hangs `b` below `u`, which never
 * carried the track, while `b` keeps its edge to `r` or `r` leaves, and the leaf's gap NACK reaches `b`.
 */
async function passGapNackOfRelayMovedBelowU(ack: 'none' | 'receiver', parent: 'keeps-r' | 'leaves-r'): Promise<PassedRelayGapNack> {
    const gap = await createGapChain({
        ack,
        originLayout: B_BELOW_R_BESIDE_U,
        relayChildPeerIds: ['b'],
        relayLayout: createOriginOverlay(B_BELOW_R_BESIDE_U.r!, B_BELOW_R_BESIDE_U),
        secondRelay: { neighbourPeerIds: ['r', 'c', 'u'], initialOverlay: createOriginOverlay(B_BELOW_R_BESIDE_U.b!, B_BELOW_R_BESIDE_U) },
        thirdRelay: { neighbourPeerIds: ['a', 'b'], initialOverlay: createOriginOverlay(B_BELOW_R_BESIDE_U.u!, B_BELOW_R_BESIDE_U) },
        leaf: { neighbourPeerIds: ['b'], initialOverlay: createOriginOverlay(B_BELOW_R_BESIDE_U.c!, B_BELOW_R_BESIDE_U) }
    });
    const secondRelay = gap.secondRelay!;
    await deliverEach(gap.frames, gap.relay, 'a');
    await drainUntil(async () => (await gap.relay.readSent('b')).length >= gap.frames.length);
    await deliverEach(await gap.relay.readSent('b'), secondRelay, 'r');
    await drainUntil(async () => (await secondRelay.readSent('c')).length >= gap.frames.length);
    const rowBefore = await secondRelay.readPendingAck({ msgId: gap.frames[2]!.id.msgId, fromPeerId: 'c' });

    promoteLayout(gap, B_BELOW_U, [gap.leaf, gap.relay, secondRelay, gap.thirdRelay!]);
    if (parent === 'leaves-r') {
        await secondRelay.closeEdge('r');
    }
    await deliverEach((await secondRelay.readSent('c')).filter((copy) => copy.ordering?.seq !== 2), gap.leaf, 'b');
    await drainUntil(async () => findGapNack(await gap.leaf.readSent('b')) !== undefined);
    const passedBefore = { r: (await secondRelay.readSent('r')).length, u: (await secondRelay.readSent('u')).length };
    await deliverEach(await gap.leaf.readSent('b'), secondRelay, 'c');
    await drainUntil(async () =>
        findGapNack([...(await secondRelay.readSent('r')).slice(passedBefore.r), ...(await secondRelay.readSent('u')).slice(passedBefore.u)]) !==
            undefined
    );
    const passed = {
        r: (await secondRelay.readSent('r')).slice(passedBefore.r),
        u: (await secondRelay.readSent('u')).slice(passedBefore.u)
    };
    return { gap, rowBefore, passed };
}

/** `relay` receives what `b` passed it, and the origin answers what `relay` passes on. */
async function passOnToOrigin(
    gap: GapChain,
    relay: RtcRelayOverlayFixture,
    passed: readonly ALMessage[]
): Promise<Readonly<{ relayed: readonly ALMessage[]; outcomes: ReadonlyMap<ALMessage, ALOutboundControlAdmissionResult['kind']>; }>> {
    const relayedBefore = (await relay.readSent('a')).length;
    await deliverEach(passed, relay, 'b');
    await drainUntil(async () => findGapNack((await relay.readSent('a')).slice(relayedBefore)) !== undefined);
    const relayed = (await relay.readSent('a')).slice(relayedBefore);
    return { relayed, outcomes: await acceptEachAtOrigin(gap, relayed) };
}

/** The four relays down one line below the origin, `a`, `r`, `b`, `u`, `y` and the leaf `c`, and each one's edges. */
interface LineBelowR {
    readonly gap: GapChain;
    readonly relays: Readonly<Record<'b' | 'u' | 'y', RtcRelayOverlayFixture>>;
    readonly neighbourPeerIds: Readonly<Record<'b' | 'u' | 'y', readonly string[]>>;
}

/** The line `a`, `r`, `b`, `u`, `y`, `c`; `yLinksOrigin`, `y` also holds an open edge to the origin. */
async function createLineBelowR(input: Readonly<{ yLinksOrigin: boolean; thirdRelaySubscribes?: true; }>): Promise<LineBelowR> {
    const tree = LINE_BELOW_R;
    const neighbourPeerIds = { b: ['r', 'u', 'y'], u: ['b', 'y'], y: ['u', 'b', 'c', ...(input.yLinksOrigin ? ['a'] : [])] };
    const gap = await createGapChain({
        ack: 'none',
        originLayout: tree,
        relayChildPeerIds: ['b'],
        relayLayout: createOriginOverlay(tree.r!, tree),
        secondRelay: { neighbourPeerIds: neighbourPeerIds.b, initialOverlay: createOriginOverlay(tree.b!, tree) },
        thirdRelay: { neighbourPeerIds: neighbourPeerIds.u, initialOverlay: createOriginOverlay(tree.u!, tree) },
        thirdRelaySubscribes: input.thirdRelaySubscribes,
        fourthRelay: { neighbourPeerIds: neighbourPeerIds.y, initialOverlay: createOriginOverlay(tree.y!, tree) },
        leaf: { neighbourPeerIds: ['y'], initialOverlay: createOriginOverlay(tree.c!, tree) }
    });
    return { gap, relays: { b: gap.secondRelay!, u: gap.thirdRelay!, y: gap.fourthRelay! }, neighbourPeerIds };
}

/** The line carries the track from the origin down to `y`, every copy on every link. */
async function passTrackDownToY(gap: GapChain, relays: LineBelowR['relays']): Promise<void> {
    await deliverEach(gap.frames, gap.relay, 'a');
    await passDown({ from: gap.relay, toPeerId: 'b', to: relays.b, fromPeerId: 'r', count: gap.frames.length });
    await passDown({ from: relays.b, toPeerId: 'u', to: relays.u, fromPeerId: 'b', count: gap.frames.length });
    await passDown({ from: relays.u, toPeerId: 'y', to: relays.y, fromPeerId: 'u', count: gap.frames.length });
}

/** The leaf receives `y`'s copies but seq 2, which is lost on the way to it or above; what it then sends `y`. */
async function readLeafGapReport(gap: GapChain, y: RtcRelayOverlayFixture): Promise<readonly ALMessage[]> {
    await drainUntil(async () => (await y.readSent('c')).length >= 2);
    await deliverEach((await y.readSent('c')).filter((copy) => copy.ordering?.seq !== 2), gap.leaf, 'y');
    await drainUntil(async () => findGapNack(await gap.leaf.readSent('y')) !== undefined);
    return await gap.leaf.readSent('y');
}

/** The peers each relay passed a gap NACK on to, over its edges to its neighbours. */
async function readPassedGapNacks<TPeerId extends string>(
    relays: Readonly<Record<TPeerId, RtcRelayOverlayFixture>>,
    neighbourPeerIds: Readonly<Record<TPeerId, readonly string[]>>
): Promise<Readonly<Record<string, readonly string[]>>> {
    return Object.fromEntries(
        await Promise.all(
            (Object.entries(relays) as [TPeerId, RtcRelayOverlayFixture][]).map(async ([peerId, relay]) =>
                [peerId, await readPassedGapNackPeers(relay, neighbourPeerIds[peerId])] as const
            )
        )
    );
}

/** How many times the relays passed a gap NACK on, in all. */
function countPassedGapNacks(passed: Readonly<Record<string, readonly string[]>>): number {
    return Object.values(passed).reduce((count, peerIds) => count + peerIds.length, 0);
}

/** For `rounds` rounds, each relay receives what each other relay has sent it since the last round. */
async function passBetweenRelays(relays: Readonly<Record<string, RtcRelayOverlayFixture>>, rounds: number): Promise<void> {
    const deliveredByLink = new Map<string, number>();
    for (let round = 0; round < rounds; round++) {
        for (const [fromPeerId, from] of Object.entries(relays)) {
            for (const [toPeerId, to] of Object.entries(relays)) {
                const sent = fromPeerId === toPeerId ? [] : await from.readSent(toPeerId);
                const link = `${fromPeerId}>${toPeerId}`;
                await deliverEach(sent.slice(deliveredByLink.get(link) ?? 0), to, fromPeerId);
                deliveredByLink.set(link, sent.length);
            }
        }
        await drainUntil(() => false, 20);
    }
}

/** The peer each gap NACK the relay passed on went to, over its edges to `neighbourPeerIds`. */
async function readPassedGapNackPeers(relay: RtcRelayOverlayFixture, neighbourPeerIds: readonly string[]): Promise<readonly string[]> {
    const peerIds: string[] = [];
    for (const peerId of neighbourPeerIds) {
        for (const control of await relay.readSentControls(peerId)) {
            if (control.type === 'nack' && control.payload.reason === 'gap') {
                peerIds.push(peerId);
            }
        }
    }
    return peerIds;
}

/** The leaf and the origin promote the layout that parents the leaf on the origin, and the origin's edge to it opens. */
function promoteDirectLeafLayout(gap: GapChain): void {
    const layout = toPromotedLayout(DIRECT_LEAF);
    const atLeaf = toAcceptedLayout(gap.chain.snapshot, layout, 'c');
    gap.leaf.acceptSnapshot(atLeaf.snapshot);
    gap.leaf.acceptOverlay(atLeaf.overlay);
    const atOrigin = toAcceptedLayout(gap.chain.snapshot, layout, 'a');
    gap.chain.origin.groups.accept('room', atOrigin.snapshot);
    gap.chain.origin.acceptOverlay(atOrigin.overlay);
    gap.chain.origin.ready.peerIds = DIRECT_LEAF.a!;
}

/** The chain with a second relay `b` in the room, which the origin never sends the track to; the leaf's edge to `b` is open. */
async function createReshapeOntoSecondRelay(
    ack: 'none' | 'receiver',
    secondRelayNeighbourPeerIds: readonly string[] = ['a', 'c'],
    leafReplacedLayoutOverlapMs?: number
): Promise<GapChain> {
    return await createGapChain({
        ack,
        relayLayout: createOriginOverlay(RELAYED_LEAF_BESIDE_B.r!, RELAYED_LEAF_BESIDE_B),
        secondRelay: {
            neighbourPeerIds: secondRelayNeighbourPeerIds,
            initialOverlay: createOriginOverlay(RELAYED_LEAF_BESIDE_B.b!, RELAYED_LEAF_BESIDE_B)
        },
        leaf: {
            neighbourPeerIds: ['r', 'b'],
            initialOverlay: createOriginOverlay(RELAYED_LEAF_BESIDE_B.c!, RELAYED_LEAF_BESIDE_B),
            replacedLayoutOverlapMs: leafReplacedLayoutOverlapMs
        }
    });
}

/** The copy of each of `seqs` among `copies`, in that order. */
function toCopiesBySeq(copies: readonly ALMessage[], seqs: readonly number[]): readonly ALMessage[] {
    return seqs.map((seq) => {
        const copy = copies.find((candidate) => candidate.ordering?.seq === seq);
        if (copy === undefined) {
            throw new Error(`No copy of ${seq}`);
        }
        return copy;
    });
}

/** The leaf's renewal to `b` reaches the origin through `b`, and the origin's copy of the missing send comes back the same way. */
async function serveGapThroughSecondRelay(gap: GapChain): Promise<void> {
    const secondRelay = gap.secondRelay!;
    await deliverEach(await gap.leaf.readSent('b'), secondRelay, 'c');
    await drainUntil(async () => findGapNack(await secondRelay.readSent('a')) !== undefined);
    await acceptEachAtOrigin(gap, await secondRelay.readSent('a'));
    await drainUntil(() => (gap.chain.origin.channels.b?.sent.length ?? 0) > 0);
    await deliverEach(gap.chain.origin.channels.b!.sent, secondRelay, 'a');
    await drainUntil(async () => (await secondRelay.readSent('c')).length > 0);
    await deliverEach(await secondRelay.readSent('c'), gap.leaf, 'b');
    await drainUntil(() => gap.leaf.delivered.length >= gap.frames.length, 60);
}

/** The relay `r` leaves the room: the leaf, `b` and the origin accept a snapshot without it and a layout that parents the leaf on `b`. */
function acceptRoomWithoutRelay(gap: GapChain): void {
    const present = gap.chain.snapshot;
    const left = present.activeSessions.find((session) => session.sessionId === 'r')!;
    const withoutRelay = {
        ...present,
        activeSessions: present.activeSessions.filter((session) => session.sessionId !== 'r'),
        members: present.members.filter((member) => member.principalId !== left.principalId)
    };
    const tree: SessionNextHops = { a: ['b'], b: ['a', 'c'], c: ['b'] };
    const layout = toPromotedLayout(tree);
    for (const [session, sessionId] of [[gap.leaf, 'c'], [gap.secondRelay!, 'b']] as const) {
        const accepted = toAcceptedLayout(withoutRelay, layout, sessionId);
        session.acceptSnapshot(accepted.snapshot);
        session.acceptOverlay(accepted.overlay);
    }
    const atOrigin = toAcceptedLayout(withoutRelay, layout, 'a');
    gap.chain.origin.groups.accept('room', atOrigin.snapshot);
    gap.chain.origin.acceptOverlay(atOrigin.overlay);
    gap.chain.origin.ready.peerIds = tree.a!;
}

/** Each of `controls` decoded as the peer control it carries; a receipt or another message is left out. */
function toPeerControls(controls: readonly ALMessage[]): readonly ALPeerControlMessage[] {
    return controls.flatMap((control) => {
        const parsed = decodeALControlMessage(control).right;
        return parsed === undefined || isALServerControlMessage(parsed) ? [] : [parsed];
    });
}

/** The origin and `sessions` promote `tree`, and the origin's edges to its next hops in it are open. */
function promoteLayout(gap: GapChain, tree: SessionNextHops, sessions: readonly RtcRelayOverlayFixture[]): void {
    const layout = toPromotedLayout(tree);
    const sessionIds = new Map<RtcRelayOverlayFixture, string>([[gap.leaf, 'c'], [gap.relay, 'r']]);
    if (gap.secondRelay !== undefined) {
        sessionIds.set(gap.secondRelay, 'b');
    }
    if (gap.thirdRelay !== undefined) {
        sessionIds.set(gap.thirdRelay, 'u');
    }
    if (gap.fourthRelay !== undefined) {
        sessionIds.set(gap.fourthRelay, 'y');
    }
    for (const session of sessions) {
        const promoted = toAcceptedLayout(gap.chain.snapshot, layout, sessionIds.get(session)!);
        session.acceptSnapshot(promoted.snapshot);
        session.acceptOverlay(promoted.overlay);
    }
    const atOrigin = toAcceptedLayout(gap.chain.snapshot, layout, 'a');
    gap.chain.origin.groups.accept('room', atOrigin.snapshot);
    gap.chain.origin.acceptOverlay(atOrigin.overlay);
    gap.chain.origin.ready.peerIds = tree.a!;
}

/** The leaf's ACKs reach the relays they are addressed to, and the relays' forwards reach the origin. */
async function confirmThroughRelays(gap: GapChain): Promise<void> {
    await drainUntil(async () => (await gap.leaf.readSentControls('b')).some((control) => control.type === 'ack'));
    for (const relay of [gap.relay, gap.secondRelay!]) {
        const relayPeerId = relay === gap.relay ? 'r' : 'b';
        const relayedBefore = (await relay.readSent('a')).length;
        await deliverEach(await gap.leaf.readSent(relayPeerId), relay, 'c');
        await drainChainUntilQuiet(gap);
        await acceptEachAtOrigin(gap, (await relay.readSent('a')).slice(relayedBefore));
    }
}

/** Each gap NACK and repair request among `controls`, as its type, its request number and the peer it is addressed to. */
function readGapRequests(controls: readonly ALMessage[]): readonly (readonly [string, number | undefined, string])[] {
    return controls.flatMap((control): (readonly [string, number | undefined, string])[] => {
        const parsed = decodeALControlMessage(control).right;
        return (parsed?.type === 'nack' && parsed.payload.reason === 'gap') || parsed?.type === 'repair'
            ? [[parsed.type, parsed.payload.gapRequestNumber, parsed.payload.toPeerId]]
            : [];
    });
}
