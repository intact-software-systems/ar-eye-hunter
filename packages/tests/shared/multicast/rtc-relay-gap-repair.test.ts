import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALAdmissionStoredValue } from '@shared/alm/al-admission-backend.ts';
import { toALInboundControlPendingKey } from '@shared/alm/inbound/control/al-inbound-control-rows.ts';

import { drainUntil } from '../advance-until.ts';
import type { SessionNextHops } from './rtc-layout-mesh-fixture.ts';
import {
    createOriginOverlay,
    ORIGIN_ROOM,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';
import {
    PUBLISH_AND_SUBSCRIBE,
    PUBLISH_ONLY,
    SUBSCRIBE_ONLY
} from './rtc-publication-proof-fixtures.ts';
import {
    createOriginRelayChain,
    deliverEach,
    readOrderingPositions,
    toGrantsSnapshot
} from './rtc-relay-chain-test-support.ts';
import {
    acceptAtOrigin,
    acceptEachAtOrigin,
    advanceChainBy,
    createGapChain,
    drainChainUntilQuiet,
    forwardTrack,
    GRANTS,
    passDown,
    readAdmissionOutcomes,
    readChainLinks,
    readOriginUnconfirmed,
    receiveAtLeaf,
    RELAY_NAMESPACE,
    repairThroughRelay,
    type ChainGrants,
    type GapChain
} from './rtc-relay-gap-chain-fixture.ts';
import {
    findGapNack,
    readGapNack,
    readGapNackMessage,
    readGapRequestNumber,
    readLeafControls,
    readOwnAcks,
    readRelayedNacks,
    readRelayUpwardControls,
    toGapNack
} from './rtc-relay-gap-nack-fixture.ts';

import {
    signTestALReceiptControl,
    toTestALNackPayload,
    verifyTestALReceiptControl
} from '../../al-control-test-payloads.ts';

/** Seq 2 is frozen while the relay holds subscribe and the leaf does not; seq 3 under the chain's own grants again. */
const SEQ_2_WITHOUT_LEAF: Readonly<Record<number, ChainGrants>> = {
    2: { a: PUBLISH_AND_SUBSCRIBE, r: PUBLISH_AND_SUBSCRIBE, c: PUBLISH_ONLY },
    3: GRANTS
};

/** The leaf `c` below the relay `b`, itself below the relay `r`, with no other session. */
const LEAF_BELOW_B_BELOW_R_ALONE: SessionNextHops = { a: ['r'], r: ['a', 'b'], b: ['r', 'c'], c: ['b'] };

describe('a gap below a publish-only RTC relay on a receipted ordered granted track (S4ii-R4)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('forwards the leaf\'s gap NACK toward the origin, writing nothing, and forwards the origin\'s repair to the leaf', async () => {
        const gap = await createGapChain({ ack: 'receiver' });
        await forwardTrack(gap, [1, 2, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        const leafControls = await readLeafControls(gap);
        const nack = readGapNack(leafControls);
        const rowBefore = readRelayRow(gap, nack.payload.msgId);

        await deliverEach(leafControls, gap.relay, 'c');
        const admissions = await acceptAtOrigin(gap, await readRelayUpwardControls(gap));
        await repairThroughRelay(gap);

        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
        expect(readOrderingPositions(gap.leaf)).toEqual([['entered', 1, 0]]);
        expect(readRelayedNacks(await gap.relay.readSentControls('a'))).toEqual([
            { control: ['nack', 'c', 'gap'], orderingKey: nack.payload.orderingKey, missingRanges: '2-2' }
        ]);
        expect(readOrderingPositions(gap.relay)).toEqual([]);
        expect(rowBefore).toBeDefined();
        expect(readRelayRow(gap, nack.payload.msgId)).toEqual(rowBefore);
        expect(admissions.get('gap')).toBe('committed');
        expect(readControlAdmissions(gap)).toContainEqual(
            expect.objectContaining({ outcome: 'committed', nackReason: 'gap', nackOrderingKey: nack.payload.orderingKey })
        );
        // The relay had seq 2 already: the origin's repair copy is a duplicate there, and its retried forward reaches `c`.
        expect(readAdmissionOutcomes(gap.relay, gap.frames[1]!.id.msgId)).toEqual([
            ['committed', 'admitted'],
            ['not-handled', 'duplicate']
        ]);
    });

    it('forwards the origin\'s repair as a first admission at the relay when the sequence was lost before it', async () => {
        const gap = await createGapChain({ ack: 'receiver' });
        await forwardTrack(gap, [1, 3]);
        await receiveAtLeaf(gap, [1, 3]);

        await deliverEach(await readLeafControls(gap), gap.relay, 'c');
        await acceptAtOrigin(gap, await readRelayUpwardControls(gap));
        await repairThroughRelay(gap);

        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
        expect(readOrderingPositions(gap.leaf)).toEqual([['entered', 1, 0]]);
        expect(readAdmissionOutcomes(gap.relay, gap.frames[1]!.id.msgId)).toEqual([['committed', 'admitted']]);
    });

    it('verifies the gap NACK the leaf\'s own sign step signed at the signature origin, and repairs the gap', async () => {
        const gap = await createGapChain({ ack: 'receiver' });
        await forwardTrack(gap, [1, 2, 3]);
        await receiveAtLeaf(gap, [1, 3]);

        const leafGap = (await readLeafControls(gap)).find((control) => findGapNack([control]) !== undefined);
        await deliverEach(await readLeafControls(gap), gap.relay, 'c');
        const relayedGap = (await readRelayUpwardControls(gap)).find((control) => findGapNack([control]) !== undefined);
        const admissions = await acceptAtOrigin(gap, await readRelayUpwardControls(gap));
        await repairThroughRelay(gap);

        expect(leafGap === undefined ? false : await verifyTestALReceiptControl(gap.chain.keys.c!, leafGap)).toBe(true);
        expect(relayedGap === undefined ? false : await verifyTestALReceiptControl(gap.chain.keys.c!, relayedGap)).toBe(true);
        expect(admissions.get('gap')).toBe('committed');
        expect(gap.chain.origin.diagnostics.some((event) => event.kind === 'control-admission' && event.proofRefusal !== undefined))
            .toBe(false);
        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
    });

    it('serves no copy toward a leaf the origin froze into the next sequence but not the missing one (D530)', async () => {
        const gap = await createGapChain({ ack: 'receiver', grantsBySeq: SEQ_2_WITHOUT_LEAF });
        await forwardTrack(gap, [1, 2, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        const sentBefore = gap.chain.origin.channels.r!.sent.length;

        // Seq 3 names the leaf's prior as 1, so the leaf sees no gap; a stale gap NACK still asks for seq 2.
        await gap.relay.receive(await toGapNack(gap, { fromPeerId: 'c', logicalRecipientPeerId: 'c', revealing: gap.frames[2]! }), 'c');
        const admissions = await acceptAtOrigin(gap, await readRelayUpwardControls(gap));
        const sentAtAdmission = gap.chain.origin.channels.r!.sent.slice(sentBefore);
        // Past the longest bounded hold the leaf keeps its gap open (10.5 s).
        await vi.advanceTimersByTimeAsync(11_000);

        expect(gap.frames.map((frame) => frame.targets)).toMatchObject([
            { recipientPeerIds: ['c'] },
            { recipientPeerIds: ['r'] },
            { recipientPeerIds: ['c'] }
        ]);
        expect(readRelayedNacks(await gap.relay.readSentControls('a'))).toContainEqual(
            expect.objectContaining({ control: ['nack', 'c', 'gap'], missingRanges: '2-2' })
        );
        // The NACK names seq 3, which the leaf is owed, so it commits; the repair of seq 2 then admits no copy for it.
        expect(admissions.get('gap')).toBe('committed');
        expect(sentAtAdmission).toEqual([]);
        // Only the receipt retries of the sequences the leaf is owed follow: no repair, no refusal control.
        expect(gap.chain.origin.channels.r!.sent.slice(sentBefore).map((sent) => sent.ordering?.seq).filter((seq) => seq !== 1 && seq !== 3))
            .toEqual([]);
    });

    it('serves nothing for the relay\'s gap NACK once the origin\'s publish is revoked (D519)', async () => {
        const gap = await createGapChain({ ack: 'receiver' });
        await forwardTrack(gap, [1, 2, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        await deliverEach(await readLeafControls(gap), gap.relay, 'c');
        const upward = await readRelayUpwardControls(gap);
        const sentBefore = gap.chain.origin.channels.r!.sent.length;

        gap.chain.origin.groups.accept('room', toGrantsSnapshot(gap.chain.snapshot, 4, { a: SUBSCRIBE_ONLY }));
        const admissions = await acceptAtOrigin(gap, upward);

        expect(admissions.get('gap')).toBe('not-handled');
        expect(gap.chain.origin.channels.r!.sent.slice(sentBefore)).toEqual([]);
    });

    it('refuses at the relay a gap NACK from a neighbour its row does not wait on, and relays the waited leaf\'s', async () => {
        // `d` is a neighbour of the relay outside the room, so the relay forwards it nothing and its row waits on `c` alone.
        const gap = await createGapChain({ ack: 'receiver', relayChildPeerIds: ['c', 'd'] });
        await forwardTrack(gap, [1, 2, 3]);
        await receiveAtLeaf(gap, [1]);
        const revealing = gap.frames[2]!;

        await gap.relay.receive(await toGapNack(gap, { fromPeerId: 'd', logicalRecipientPeerId: 'c', revealing }), 'd');
        const relayedFromStranger = readRelayedNacks(await gap.relay.readSentControls('a'));
        await gap.relay.receive(await toGapNack(gap, { fromPeerId: 'c', logicalRecipientPeerId: 'c', revealing }), 'c');
        await readRelayUpwardControls(gap);

        expect(readRelayRow(gap, revealing.id.msgId)).toMatchObject({ value: { kind: 'pending', value: { expectedFromPeerIds: ['c'] } } });
        expect(readAdmissionOutcomes(gap.relay, 'leaf-gap-d')).toEqual([['not-handled', 'control']]);
        expect(relayedFromStranger).toEqual([]);
        expect(readRelayedNacks(await gap.relay.readSentControls('a')).map(({ control }) => control)).toEqual([
            ['nack', 'c', 'gap']
        ]);
    });

    it('renews the gap across the relay while the leaf holds the revealing message buffered, and confirms it once on the release', async () => {
        const gap = await createGapChain({ ack: 'receiver' });
        const revealing = gap.frames[2]!;
        await forwardTrack(gap, [1, 2, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        await deliverEach(await readLeafControls(gap), gap.relay, 'c');
        const firstRequest = await readRelayUpwardControls(gap);
        const links = await readChainLinks(gap);
        await acceptAtOrigin(gap, firstRequest);

        // The origin's repair copy and its receipt retry of seq 3 cross the relay; every forward of seq 2 to `c` is lost.
        await advanceChainBy(gap, 2_000);
        await deliverEach(gap.chain.origin.channels.r!.sent.slice(links.originToRelay), gap.relay, 'a');
        await drainChainUntilQuiet(gap);
        const forwardedToLeaf = (await gap.relay.readSent('c')).slice(links.relayToLeaf);
        expect(forwardedToLeaf.map((copy) => copy.ordering?.seq)).toEqual(expect.arrayContaining([2, 3]));
        await deliverEach(forwardedToLeaf.filter((copy) => copy.ordering?.seq !== 2), gap.leaf, 'r');
        await advanceChainBy(gap, 2_600);
        await deliverEach((await gap.leaf.readSent('r')).slice(links.leafToRelay), gap.relay, 'c');
        await drainChainUntilQuiet(gap);
        const upward = (await gap.relay.readSent('a')).slice(links.relayToOrigin);
        const renewal = upward.find((control) => readGapRequestNumber(control, 'c') === 3);
        const outcomes = await acceptEachAtOrigin(gap, upward);

        expect(readOwnAcks(await gap.leaf.readSentControls('r'), revealing)).toEqual([]);
        expect(renewal).toBeDefined();
        expect(renewal === undefined ? undefined : outcomes.get(renewal)).toBe('committed');
        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1]);
        expect(await readOriginUnconfirmed(gap, revealing)).toContain('c');

        // The release delivers the revealing message, and its one `delivered` is the confirmation the origin counts.
        const leafSentBefore = (await gap.leaf.readSent('r')).length;
        const relaySentBefore = (await gap.relay.readSent('a')).length;
        await gap.leaf.receive(forwardedToLeaf.find((copy) => copy.ordering?.seq === 2)!, 'r');
        await drainUntil(() => gap.leaf.delivered.length >= gap.frames.length);
        await drainUntil(async () => readOwnAcks(await gap.leaf.readSentControls('r'), revealing).length > 0);
        await deliverEach((await gap.leaf.readSent('r')).slice(leafSentBefore), gap.relay, 'c');
        await drainUntil(async () => (await gap.relay.readSent('a')).length > relaySentBefore);
        await acceptAtOrigin(gap, (await gap.relay.readSent('a')).slice(relaySentBefore));

        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
        expect(readOwnAcks(await gap.leaf.readSentControls('r'), revealing)).toEqual(['delivered']);
        expect(gap.chain.origin.settlements).toContainEqual(
            expect.objectContaining({ kind: 'acknowledgement', msgId: revealing.id.msgId, confirmedRecipientPeerIds: ['c'], complete: true })
        );
    });
});

describe('a gap below a publish-only RTC relay on an unreceipted ordered granted track (6c)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('relays the gap NACK of a track without a receipt and the origin\'s repair reaches the leaf', async () => {
        const gap = await createGapChain({ ack: 'none' });
        await forwardTrack(gap, [1, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        const leafControls = await readLeafControls(gap);
        const nack = readGapNack(leafControls);

        await deliverEach(leafControls, gap.relay, 'c');
        const admissions = await acceptAtOrigin(gap, await readRelayUpwardControls(gap));
        await repairThroughRelay(gap);

        expect(readAdmissionOutcomes(gap.relay, readGapNackMessage(leafControls).id.msgId)).toEqual([['committed', 'control']]);
        expect(readRelayedNacks(await gap.relay.readSentControls('a'))).toEqual([
            { control: ['nack', 'c', 'gap'], orderingKey: nack.payload.orderingKey, missingRanges: '2-2' }
        ]);
        expect(readRelayRow(gap, nack.payload.msgId)).toBeUndefined();
        expect(admissions.get('gap')).toBe('committed');
        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
    });

    it.each([
        { signing: 'at once', leafSigning: undefined },
        { signing: 'slowly', leafSigning: 'slowly' as const }
    ])(
        'a leaf whose room presence went empty grants its renewal the wire limit, so the relay passes it on (ruling 20), signing $signing',
        async ({ leafSigning }) => {
            const gap = await createGapChain({ ack: 'none', leafSigning });
            await forwardTrack(gap, [1, 3]);
            await receiveAtLeaf(gap, [1, 3]);
            const report = await readLeafControls(gap);
            const snapshot = gap.chain.snapshot;
            gap.leaf.acceptSnapshot({ ...snapshot, group: { ...snapshot.group, snapshotVersion: snapshot.group.snapshotVersion + 10 }, activeSessions: [] });
            await advanceChainBy(gap, 1_500);
            const renewal = (await gap.leaf.readSent('r')).slice(report.length);

            await deliverEach(renewal, gap.relay, 'c');
            const relayed = readGapNackMessage(await readRelayUpwardControls(gap));

            // The chain's three sessions granted the report 2; presence that names nobody bounds nothing at the leaf, and the
            // relay, whose room still names three sessions, forwards no more than one fewer than its own grant of 2.
            expect(readGapNack(report).payload.relayHopsLeft).toBe(2);
            expect(readGapNack(renewal).payload).toMatchObject({ gapRequestNumber: 2, relayHopsLeft: AL_GAP_NACK_RELAY_HOP_LIMIT });
            expect(readGapNack([relayed]).payload).toMatchObject({ fromPeerId: 'r', gapRequestNumber: 2, relayHopsLeft: 1 });
        }
    );

    it('repairs a sequence the relay forwarded and its child lost: the relay passes the parent\'s repair copy down again', async () => {
        const gap = await createGapChain({ ack: 'none' });
        await forwardTrack(gap, [1, 2, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        await deliverEach(await readLeafControls(gap), gap.relay, 'c');
        const admissions = await acceptAtOrigin(gap, await readRelayUpwardControls(gap));

        await repairThroughRelay(gap);

        expect(admissions.get('gap')).toBe('committed');
        expect(readAdmissionOutcomes(gap.relay, gap.frames[1]!.id.msgId)).toEqual([
            ['committed', 'admitted'],
            ['not-handled', 'duplicate']
        ]);
        expect(gap.chain.origin.channels.r!.sent.slice(gap.frames.length).map((copy) => copy.ordering?.seq)).toEqual([2]);
        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
    });

    it('passes the leaf\'s gap NACK upward with the leaf\'s own signature, which the origin verifies before it repairs a loss below the relay (ruling 19)', async () => {
        const gap = await createGapChain({ ack: 'none' });
        await forwardTrack(gap, [1, 2, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        await deliverEach(await readLeafControls(gap), gap.relay, 'c');
        const upward = readGapNackMessage(await readRelayUpwardControls(gap));
        const admissions = await acceptAtOrigin(gap, [upward]);
        await repairThroughRelay(gap);

        expect(readGapNack([upward]).payload).toMatchObject({ fromPeerId: 'r', logicalRecipientPeerId: 'c' });
        expect(await verifyTestALReceiptControl(gap.chain.keys.c!, upward)).toBe(true);
        expect(admissions.get('gap')).toBe('committed');
        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
    });

    it('a child that already holds the message reads the copy the relay passes down a duplicate and answers nothing', async () => {
        const gap = await createGapChain({ ack: 'none' });
        await forwardTrack(gap, [1, 2, 3]);
        await receiveAtLeaf(gap, [1, 2, 3]);
        const links = await readChainLinks(gap);

        await gap.relay.receive(gap.frames[1]!, 'a');
        await drainUntil(async () => (await gap.relay.readSent('c')).length > links.relayToLeaf);
        const passedDown = (await gap.relay.readSent('c')).slice(links.relayToLeaf);
        await deliverEach(passedDown, gap.leaf, 'r');
        await drainChainUntilQuiet(gap);

        expect(passedDown.map((copy) => copy.ordering?.seq)).toEqual([2]);
        expect(readAdmissionOutcomes(gap.leaf, gap.frames[1]!.id.msgId)).toEqual([
            ['committed', 'admitted'],
            ['not-handled', 'duplicate']
        ]);
        expect((await gap.leaf.readSent('r')).slice(links.leafToRelay)).toEqual([]);
        expect(gap.leaf.delivered.map((message) => message.ordering?.seq)).toEqual([1, 2, 3]);
    });

    it('forwards each admission of one numbered request; the origin admits it once and reads the repeat `duplicate`, repairing once', async () => {
        const gap = await createGapChain({ ack: 'none' });
        await forwardTrack(gap, [1, 3]);
        await receiveAtLeaf(gap, [1, 3]);
        const revealing = gap.frames[2]!;

        await gap.relay.receive(await toGapNack(gap, { fromPeerId: 'c', logicalRecipientPeerId: 'c', revealing, controlMsgId: 'leaf-gap-1' }), 'c');
        await gap.relay.receive(await toGapNack(gap, { fromPeerId: 'c', logicalRecipientPeerId: 'c', revealing, controlMsgId: 'leaf-gap-1-again' }), 'c');
        await drainUntil(async () => readRelayedNacks(await gap.relay.readSentControls('a')).length >= 2);
        const outcomes = await acceptEachAtOrigin(gap, await gap.relay.readSent('a'));
        await drainChainUntilQuiet(gap);

        expect([...outcomes.values()]).toEqual(['committed', 'duplicate']);
        expect(gap.chain.origin.channels.r!.sent.slice(gap.frames.length).map((copy) => copy.ordering?.seq)).toEqual([2]);
    });

    it('refuses at the relay a gap NACK from a child outside the frozen audience, or naming a recipient outside it', async () => {
        const gap = await createGapChain({ ack: 'none', relayChildPeerIds: ['c', 'd'] });
        await forwardTrack(gap, [1, 2, 3]);
        await receiveAtLeaf(gap, [1]);
        const revealing = gap.frames[2]!;

        await gap.relay.receive(await toGapNack(gap, { fromPeerId: 'd', logicalRecipientPeerId: 'd', revealing }), 'd');
        await gap.relay.receive(
            await toGapNack(gap, { fromPeerId: 'c', logicalRecipientPeerId: 'd', revealing, controlMsgId: 'leaf-gap-c-for-d' }),
            'c'
        );
        await drainChainUntilQuiet(gap);

        expect(readAdmissionOutcomes(gap.relay, 'leaf-gap-d')).toEqual([['not-handled', 'control']]);
        expect(readAdmissionOutcomes(gap.relay, 'leaf-gap-c-for-d')).toEqual([['not-handled', 'control']]);
        expect(await gap.relay.readSentControls('a')).toEqual([]);
    });

    it('admits a ready room neighbour\'s gap NACK for a room broadcast its origin froze, and leaves a peer that is no ready neighbour\'s unhandled', async () => {
        const { origin } = await createOriginRelayChain(GRANTS);
        const sentBefore = origin.channels.r!.sent.length;
        const [missing, message] = await publishRoomBroadcastFrames(origin);
        const toRoomBroadcastGapNack = (fromPeerId: string): ALMessage =>
            newALNackControlMessage(
                { v: 4, msgId: `broadcast-gap-${fromPeerId}`, ts: Date.now(), senderId: fromPeerId, traceId: message.id.traceId },
                toTestALNackPayload({
                    msgId: message.id.msgId,
                    fromPeerId,
                    toPeerId: 'a',
                    originPeerId: 'a',
                    logicalRecipientPeerId: fromPeerId,
                    reason: 'gap',
                    orderingKey: toALOrderingTrackKey(message),
                    expectedSeq: 2,
                    missingRanges: [{ from: 2, to: 2 }],
                    observedAtEpochMs: Date.now()
                })
            );

        const fromNoNeighbour = await origin.manager.acceptControlMessage(toRoomBroadcastGapNack('c'));
        const fromNeighbour = await origin.manager.acceptControlMessage(toRoomBroadcastGapNack('r'));
        await drainUntil(async () => (await readRepairRequesters(origin, missing)).length > 0);

        expect(origin.channels.r!.sent[sentBefore]?.targets).toMatchObject({ mode: 'multicast', recipientPeerIds: ['r', 'c'] });
        expect([fromNoNeighbour.kind, fromNeighbour.kind]).toEqual(['not-handled', 'committed']);
        expect(origin.channels.c!.sent).toEqual([]);
        expect(await readRepairRequesters(origin, missing)).toEqual(['r']);
    });

    it('admits the relay\'s gap NACK for a room broadcast its origin froze only under its recipient\'s key the room holds now (ruling 19)', async () => {
        const { origin, keys, snapshot } = await createOriginRelayChain(GRANTS);
        const [missing, message] = await publishRoomBroadcastFrames(origin);
        const relayed = async (controlMsgId: string, gapRequestNumber: number, signed: boolean) => {
            const nack = {
                type: 'nack',
                payload: toTestALNackPayload({
                    msgId: message.id.msgId,
                    fromPeerId: 'r',
                    toPeerId: 'a',
                    originPeerId: 'a',
                    logicalRecipientPeerId: 'c',
                    reason: 'gap',
                    orderingKey: toALOrderingTrackKey(message),
                    expectedSeq: 2,
                    missingRanges: [{ from: 2, to: 2 }],
                    gapRequestNumber,
                    observedAtEpochMs: Date.now()
                })
            } as const;
            const result = await origin.manager.acceptControlMessage(newALNackControlMessage(
                { v: 4, msgId: controlMsgId, ts: Date.now(), senderId: 'r', traceId: message.id.traceId },
                signed ? (await signTestALReceiptControl(keys.c!, nack)).payload : nack.payload
            ));
            return result.kind === 'rejected' ? [result.kind, result.proofRefusal?.kind] : [result.kind];
        };

        const unsigned = await relayed('relayed-unsigned', 1, false);
        const signed = await relayed('relayed-signed', 1, true);
        await drainUntil(async () => (await readRepairRequesters(origin, missing)).length > 0);
        origin.groups.accept('room', {
            ...snapshot,
            group: { ...snapshot.group, snapshotVersion: snapshot.group.snapshotVersion + 1 },
            activeSessions: snapshot.activeSessions.filter((session) => session.sessionId !== 'c')
        });
        const departed = await relayed('relayed-departed', 2, true);

        expect([unsigned, signed, departed]).toEqual([['rejected', 'missing-proof'], ['committed'], ['rejected', 'unknown-key']]);
        expect(await readRepairRequesters(origin, missing)).toEqual(['c']);
    });

    it('repairs a leaf two relays below the origin on a room broadcast its origin froze: each relay passes the gap NACK on (ruling 20)', async () => {
        const tree = LEAF_BELOW_B_BELOW_R_ALONE;
        const gap = await createGapChain({
            ack: 'none',
            originLayout: tree,
            relayChildPeerIds: ['b'],
            relayLayout: createOriginOverlay(tree.r!, tree),
            secondRelay: { neighbourPeerIds: ['r', 'c'], initialOverlay: createOriginOverlay(tree.b!, tree) },
            leaf: { neighbourPeerIds: ['b'], initialOverlay: createOriginOverlay(tree.c!, tree) }
        });
        const b = gap.secondRelay!;
        const frames = await publishRoomBroadcastTrack(gap.chain.origin, [1, 2, 3]);
        await deliverEach(frames, gap.relay, 'a');
        await passDown({ from: gap.relay, toPeerId: 'b', to: b, fromPeerId: 'r', count: frames.length });
        await drainUntil(async () => (await b.readSent('c')).length >= frames.length);
        await deliverEach((await b.readSent('c')).filter((copy) => copy.ordering?.seq !== 2), gap.leaf, 'b');
        await drainUntil(async () => findGapNack(await gap.leaf.readSent('b')) !== undefined);

        await deliverEach(await gap.leaf.readSent('b'), b, 'c');
        await drainUntil(async () => findGapNack(await b.readSent('r')) !== undefined);
        await deliverEach(await b.readSent('r'), gap.relay, 'b');
        await drainUntil(async () => findGapNack(await gap.relay.readSent('a')) !== undefined, 40);
        const relayed = readGapNackMessage(await gap.relay.readSent('a'));
        const outcomes = await acceptEachAtOrigin(gap, [relayed]);
        const toRelay = gap.chain.origin.channels.r!.sent;
        const sentToRelay = toRelay.indexOf(frames[2]!) + 1;
        await drainUntil(() => toRelay.length > sentToRelay);
        const passedToB = (await gap.relay.readSent('b')).length;
        await deliverEach(toRelay.slice(sentToRelay), gap.relay, 'a');
        await drainUntil(async () => (await gap.relay.readSent('b')).length > passedToB);
        const passedToC = (await b.readSent('c')).length;
        await deliverEach((await gap.relay.readSent('b')).slice(passedToB), b, 'r');
        await drainUntil(async () => (await b.readSent('c')).length > passedToC);
        await deliverEach((await b.readSent('c')).slice(passedToC), gap.leaf, 'b');
        await drainUntil(() => gap.leaf.delivered.filter((message) => frames.includes(message)).length >= frames.length);

        // The room's four sessions grant 3, and `b` and `r` spend one each.
        expect(readGapNack([relayed]).payload).toMatchObject({ fromPeerId: 'r', logicalRecipientPeerId: 'c', relayHopsLeft: 1 });
        expect([...outcomes.values()]).toEqual(['committed']);
        expect(gap.leaf.delivered.filter((message) => message.payload.typeId === frames[0]!.payload.typeId).map((message) => message.ordering?.seq))
            .toEqual([1, 2, 3]);
    });

    it('refuses at the relay a gap NACK from the neighbour the message arrived from', async () => {
        const gap = await createGapChain({ ack: 'none' });
        await forwardTrack(gap, [1, 2, 3]);
        await receiveAtLeaf(gap, [1]);
        const revealing = gap.frames[2]!;

        await gap.relay.receive(await toGapNack(gap, { fromPeerId: 'a', logicalRecipientPeerId: 'c', revealing }), 'a');
        await drainChainUntilQuiet(gap);

        expect(readAdmissionOutcomes(gap.relay, 'leaf-gap-a')).toEqual([['not-handled', 'control']]);
        expect(await gap.relay.readSentControls('a')).toEqual([]);
    });
});

/** The origin's seq 2 and 3 of a room broadcast that asks for no receipt, which it freezes and signs, each sent `r`. */
async function publishRoomBroadcastFrames(origin: RtcOriginOverlayFixture): Promise<readonly [ALMessage, ALMessage]> {
    const frames = [toRoomBroadcastFrame(2), toRoomBroadcastFrame(3)] as const;
    await publishEachToRelay(origin, frames);
    return frames;
}

/** The origin's `seqs` of a room broadcast that asks for no receipt, frozen and signed, each sent `r`, as sent. */
async function publishRoomBroadcastTrack(origin: RtcOriginOverlayFixture, seqs: readonly number[]): Promise<readonly ALMessage[]> {
    const sentBefore = origin.channels.r!.sent.length;
    await publishEachToRelay(origin, seqs.map(toRoomBroadcastFrame));
    return origin.channels.r!.sent.slice(sentBefore);
}

async function publishEachToRelay(origin: RtcOriginOverlayFixture, frames: readonly ALMessage[]): Promise<void> {
    for (const frame of frames) {
        const sentBeforeFrame = origin.channels.r!.sent.length;
        expect((await origin.manager.enqueueLegIfAbsent(frame, 'hold')).verdict.kind).toBe('admitted');
        await drainUntil(() => origin.channels.r!.sent.length > sentBeforeFrame);
    }
}

function toRoomBroadcastFrame(seq: number): ALMessage {
    return newALBroadcastMessage({
        scope: 'room',
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'room.chat', resourceId: `room-broadcast-${seq}`, contextId: ORIGIN_ROOM.groupId },
        typeId: 'room.chat.v1',
        resource: { text: `room broadcast ${seq}` },
        options: {
            groupRef: ORIGIN_ROOM,
            ack: 'none',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            ordering: { orderingKey: 'chat', epoch: 1, seq }
        }
    });
}

/** The requesters the origin's repair-attempt row for `message` charges, from whichever pair holds the send. */
async function readRepairRequesters(origin: RtcOriginOverlayFixture, message: ALMessage): Promise<readonly string[]> {
    const read = {
        msg: message,
        planner: (planned: ALMessage) => ({ msg: planned, dropReasonCode: undefined, lane: 'volatile' as const, preparedMessages: [] }),
        observedCanonicalEntry: undefined,
        intent: 'enqueue' as const,
        stampsAppliedSupersedence: false
    };
    const stores = [origin.resources.admissionStore, origin.resources.volatileStores?.admissionStore];
    for (const store of stores) {
        const attempt = store === undefined ? undefined : (await store.readOutgoingMessage(read)).repairAttempt;
        if (attempt !== undefined) {
            return Object.keys(attempt.attemptsByRequester);
        }
    }
    return [];
}

/** The relay's pending row for the message `msgId`, with its expiry, as its store holds it. */
function readRelayRow(gap: GapChain, msgId: string): ALAdmissionStoredValue | undefined {
    return gap.relayRows.data.get(toALInboundControlPendingKey(RELAY_NAMESPACE, msgId, 'a'));
}

function readControlAdmissions(gap: GapChain) {
    return gap.chain.origin.diagnostics.filter((event) => event.kind === 'control-admission');
}
