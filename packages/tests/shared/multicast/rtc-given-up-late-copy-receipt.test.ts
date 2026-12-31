import { describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALAckAlgo } from '@shared/al-contracts/al-policy.ts';
import { createInitialALDeliveryLifecycle } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { computeALDeliveryLifecycle } from '@shared/alm/delivery/compute-al-delivery-lifecycle.ts';
import type { GroupPublicationTopicPermissions } from '@shared/api/group-publication/group-publication-grants.ts';

import { advanceSettlingWebCrypto, drainUntil } from '../advance-until.ts';
import { createRtcGrantedTopicsFixture } from './rtc-granted-topic-reader-fixtures.ts';
import {
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    readCopies,
    toOriginDirectedSnapshot,
    useFakeClock,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';
import { PUBLICATION_TOPIC_ID, PUBLISH_ONLY, SUBSCRIBE_ONLY } from './rtc-publication-proof-fixtures.ts';
import { createChainHop, createRelayChain, GRANTED_TYPE_ID, signTrack, toGrantsSnapshot, type RelayChain } from './rtc-relay-chain-test-support.ts';
import type { RtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';
import { createRtcTopicSubscriptionsFixture } from './rtc-topic-subscription-reader-fixtures.ts';

/** The next hops of each session: the sender `a` reaches both players itself, or `c` only through the player `b`. */
type Layout = Readonly<Record<string, readonly string[]>>;

const DIRECT: Layout = { a: ['b', 'c'], b: [], c: [] };
const RELAYED: Layout = { a: ['b'], b: ['c'], c: [] };

type Receipt = Exclude<ALAckAlgo, 'none'>;

/** The sender `a` and its two players, both in the audience of every send. */
interface Room {
    readonly chain: RelayChain;
    readonly layout: Layout;
    readonly receipt: Receipt;
    readonly origin: RtcOriginOverlayFixture;
    /** Each player's page as it is now: a page loaded again takes the place of the one before it. */
    readonly players: Record<string, RtcRelayOverlayFixture>;
    /** The topics c is subscribed to now; b stays subscribed. */
    readonly topicsOfC: string[];
    /** What each link has carried so far, by its two ends and the page that sent it. */
    readonly carried: Map<string, number>;
}

const STEP_MS = 250;
/** Every answer of a send that nothing lost is back. */
const SETTLE_MS = 500;
/** Past the earliest give-up, 7 s after the gap opened, and before the sender's own retries ran out. */
const PAST_GIVE_UP_MS = 7_250;
const PAST_RETRIES_MS = 20_000;

describe('a receipted ordered send that a player receives only below its position', () => {
    useFakeClock();

    // Under `hop` and `subtree` the receipt says nothing of what c's application ran (D1118).
    it.each(
        ([
            { route: 'directly', layout: DIRECT, receipt: 'receiver', confirmed: ['b'] },
            { route: 'directly', layout: DIRECT, receipt: 'leader', confirmed: [] },
            { route: 'through a relay', layout: RELAYED, receipt: 'receiver', confirmed: ['b'] },
            { route: 'through a relay', layout: RELAYED, receipt: 'leader', confirmed: [] }
        ] satisfies readonly { route: string; layout: Layout; receipt: Receipt; confirmed: string[]; }[]).flatMap((row) => [
            { ...row, given: 'a later message', missedSeq: 2, heard: ['1', 'gave-up 2-2', '3'] },
            { ...row, given: 'the first message ever sent to it', missedSeq: 1, heard: ['started-here 1-1', '2'] }
        ])
    )(
        'ends failed when that player, reached $route, gave up $given, under a $receipt receipt',
        async ({ layout, receipt, confirmed, missedSeq, heard }) => {
            const room = await createRoom(layout, receipt);
            for (let seq = 1; seq < missedSeq; seq++) {
                await send(room, seq);
                await exchangeFor(room, SETTLE_MS, () => true);
            }
            const missed = await send(room, missedSeq);
            await send(room, missedSeq + 1);

            await exchangeFor(room, PAST_GIVE_UP_MS, (copy) => copy.id.msgId !== missed.id.msgId);
            expect(room.players.c!.heard).toEqual(heard);
            expect(readHandle(room, missed).state).toBe('transport-accepted');
            await exchangeFor(room, PAST_RETRIES_MS, () => true);

            expect(room.players.c!.heard).toEqual(heard);
            expect(readHandle(room, missed)).toMatchObject({
                state: 'failed',
                evidence: {
                    confirmedRecipientPeerIds: confirmed,
                    unconfirmedRecipientPeerIds: ['c'],
                    outsideAudienceRecipientPeerIds: [],
                    failure: { kind: 'receipt-exhausted' }
                }
            });
        }
    );

    // The price of the silence: the first copy that arrives after the give-up is not answered, so the receipt spends every
    // retry it has. Answered, it ended after one copy.
    it.each([
        { route: 'directly', layout: DIRECT, parentPeerId: 'a', copiesToC: 4 },
        { route: 'through a relay', layout: RELAYED, parentPeerId: 'b', copiesToC: 4 }
    ])('is sent again until its receipt is spent, $copiesToC copies in all, to a player reached $route', async ({ layout, parentPeerId, copiesToC }) => {
        const room = await createRoom(layout, 'receiver');
        await send(room, 1);
        await exchangeFor(room, SETTLE_MS, () => true);
        // c hears of 2 only from the copy of 3, and gives it up before the sender sends it.
        const [third] = await signTrack(room.chain, [{ seq: 3, recipientPeerIds: ['c'], priorSeqByRecipient: { c: 2 } }]);
        await room.players.c!.receive(third!, parentPeerId);
        await exchangeFor(room, PAST_GIVE_UP_MS, () => true);
        expect(room.players.c!.heard).toEqual(['1', 'gave-up 2-2', '3']);

        const late = await send(room, 2);
        await exchangeFor(room, PAST_RETRIES_MS, () => true);

        expect(await countCopiesToC(room, late)).toBe(copiesToC);
        // A relay gets each of them too; answered, it got one.
        expect(readCopies(room.origin.channels[layout.a!.at(-1)!]!.sent, late)).toBe(copiesToC);
        expect(readHandle(room, late)).toMatchObject({ state: 'failed', evidence: { unconfirmedRecipientPeerIds: ['c'] } });
    });
});

describe('a receipted ordered send to a player that passed over it unsubscribed', () => {
    useFakeClock();

    // The price of the silence. A copy below c's position does not say why c is past it, so c answers none. For a first
    // message the sender once read `acknowledged` with c outside.
    it.each([
        { lost: 'the first message sent to it, before its app ever subscribed', route: 'directly', layout: DIRECT, heardBefore: [] },
        { lost: 'the first message sent to it, before its app ever subscribed', route: 'through a relay', layout: RELAYED, heardBefore: [] },
        { lost: 'a later message', route: 'directly', layout: DIRECT, heardBefore: [1] }
    ])('ends failed when a player reached $route lost $lost, and gets it again only once it subscribed', async ({ layout, heardBefore }) => {
        const room = await createRoom(layout, 'receiver');
        for (const seq of heardBefore) {
            await send(room, seq);
            await exchangeFor(room, SETTLE_MS, () => true);
        }
        room.topicsOfC.length = 0;
        const missedSeq = heardBefore.length + 1;
        const missed = await send(room, missedSeq);
        await exchange(room, () => false);
        const passedOver = await passOverThenSubscribe(room, missedSeq + 1);

        await exchangeFor(room, PAST_RETRIES_MS, () => true);

        expect(room.players.c!.heard).toEqual(heardBefore.map(String));
        expect(readHandle(room, passedOver)).toMatchObject({ state: 'acknowledged', evidence: { outsideAudienceRecipientPeerIds: ['c'] } });
        expect(readHandle(room, missed)).toMatchObject({
            state: 'failed',
            evidence: { confirmedRecipientPeerIds: ['b'], unconfirmedRecipientPeerIds: ['c'], outsideAudienceRecipientPeerIds: [] }
        });
    });

    it.each([
        { route: 'directly', layout: DIRECT },
        { route: 'through a relay', layout: RELAYED }
    ])('ends failed though a player reached $route ran it, when its answer was lost and its page loaded again', async ({ layout }) => {
        const room = await createRoom(layout, 'receiver');
        const ran = await send(room, 1);
        await carryDown(room, () => true);
        expect(room.players.c!.heard).toEqual(['1']);
        // The page that ran it is gone, and its answer with it.
        room.topicsOfC.length = 0;
        openPage(room, 'c');
        await carryUp(room);
        await passOverThenSubscribe(room, 2);

        await exchangeFor(room, PAST_RETRIES_MS, () => true);

        expect(room.players.c!.heard).toEqual([]);
        expect(readHandle(room, ran)).toMatchObject({
            state: 'failed',
            evidence: { confirmedRecipientPeerIds: ['b'], unconfirmedRecipientPeerIds: ['c'], outsideAudienceRecipientPeerIds: [] }
        });
    });
});

describe('the receipted ordered sends around a player\'s arrival', () => {
    useFakeClock();

    it.each([
        { route: 'directly', layout: DIRECT },
        { route: 'through a relay', layout: RELAYED }
    ])('all end acknowledged when a player reached $route joins in mid-conversation and its first copies are repaired', async ({ layout }) => {
        const room = await createRoom(layout, 'receiver', PUBLISH_ONLY);
        const sends = [await send(room, 1), await send(room, 2)];
        await exchangeFor(room, SETTLE_MS, () => true);
        letCIn(room);
        sends.push(await send(room, 3), await send(room, 4));
        await exchange(room, () => false);
        sends.push(await send(room, 5));

        await exchangeFor(room, PAST_RETRIES_MS, () => true);

        expect(room.players.c!.heard).toEqual(['started-here 1-2', '3', '4', '5']);
        expect(sends.map((message) => readHandle(room, message)).map(({ state, evidence }) => [state, evidence.confirmedRecipientPeerIds])).toEqual([
            ['acknowledged', ['b']],
            ['acknowledged', ['b']],
            ['acknowledged', ['b', 'c']],
            ['acknowledged', ['b', 'c']],
            ['acknowledged', ['b', 'c']]
        ]);
    });

    it('end failed for the first two messages sent to a player that joined in mid-conversation and gave both up', async () => {
        const room = await createRoom(DIRECT, 'receiver', PUBLISH_ONLY);
        await send(room, 1);
        await send(room, 2);
        await exchangeFor(room, SETTLE_MS, () => true);
        letCIn(room);
        const firstToC = await send(room, 3);
        const secondToC = await send(room, 4);
        await send(room, 5);
        const isLost = (copy: ALMessage) => [firstToC, secondToC].some((lost) => lost.id.msgId === copy.id.msgId);
        await exchangeFor(room, PAST_GIVE_UP_MS, (copy) => !isLost(copy));
        await exchangeFor(room, PAST_RETRIES_MS, () => true);

        expect(room.players.c!.heard).toEqual(['started-here 1-4', '5']);
        for (const message of [firstToC, secondToC]) {
            expect(readHandle(room, message)).toMatchObject({ state: 'failed', evidence: { unconfirmedRecipientPeerIds: ['c'] } });
        }
    });

    it.each([
        { route: 'directly', layout: DIRECT },
        { route: 'through a relay', layout: RELAYED }
    ])('end acknowledged when the page of a player reached $route loads again with nothing stored and a lost send is repaired', async ({ layout }) => {
        const room = await createRoom(layout, 'receiver');
        await send(room, 1);
        await exchangeFor(room, SETTLE_MS, () => true);
        const missed = await send(room, 2);
        await exchange(room, () => false);
        openPage(room, 'c');
        const next = await send(room, 3);

        await exchangeFor(room, PAST_RETRIES_MS, () => true);

        expect(room.players.c!.heard).toEqual(['started-here 1-1', '2', '3']);
        for (const message of [missed, next]) {
            expect(readHandle(room, message)).toMatchObject({ state: 'acknowledged', evidence: { confirmedRecipientPeerIds: ['b', 'c'] } });
        }
    });
});

async function createRoom(layout: Layout, receipt: Receipt, grantOfC: GroupPublicationTopicPermissions = SUBSCRIBE_ONLY): Promise<Room> {
    // The lowest draw: each page gives a gap up 7 s after it opened.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const created = await createRelayChain(['a', 'b', 'c'], { a: PUBLISH_ONLY, b: SUBSCRIBE_ONLY, c: grantOfC });
    const chain = receipt === 'leader' ? { ...created, snapshot: toOriginDirectedSnapshot(created.snapshot, 'c', Date.now()) } : created;
    const origin = createRtcOriginOverlayFixture({
        snapshot: chain.snapshot,
        nextHopPeerIds: layout.a!,
        nextHopsBySessionId: layout,
        grantedTopics: createRtcGrantedTopicsFixture([PUBLICATION_TOPIC_ID]),
        publicationCrypto: chain.keys.a
    });
    const room: Room = { chain, layout, receipt, origin, players: {}, topicsOfC: [PUBLICATION_TOPIC_ID], carried: new Map() };
    openPage(room, 'b');
    openPage(room, 'c');
    return room;
}

/** Opens the page of `peerId`, with nothing stored: the first time, or again after a reload that kept its session. */
function openPage(room: Room, peerId: string): void {
    const parentPeerId = Object.keys(room.layout).find((each) => room.layout[each]!.includes(peerId))!;
    room.players[peerId] = createChainHop(room.chain, {
        selfPeerId: peerId,
        neighbourPeerIds: [parentPeerId, ...room.layout[peerId]!],
        topicSubscriptions: createRtcTopicSubscriptionsFixture(peerId === 'c' ? room.topicsOfC : [PUBLICATION_TOPIC_ID])
    });
    [...room.carried.keys()].filter((link) => link.startsWith(`${peerId}>`)).forEach((link) => room.carried.delete(link));
}

/** From now on c may read the topic, so every later send names it; the sends before it do not. */
function letCIn(room: Room): void {
    const snapshot = toGrantsSnapshot(room.chain.snapshot, room.chain.snapshot.group.snapshotVersion + 1, { c: SUBSCRIBE_ONLY });
    room.origin.groups.accept('room', snapshot);
    Object.values(room.players).forEach((player) => player.acceptSnapshot(snapshot));
}

async function send(room: Room, seq: number): Promise<ALMessage> {
    const admitted = await room.origin.manager.enqueueLegIfAbsent(
        newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: PUBLICATION_TOPIC_ID, resourceId: `feed-${seq}`, contextId: ORIGIN_ROOM.groupId },
            groupRef: ORIGIN_ROOM,
            typeId: GRANTED_TYPE_ID,
            resource: { text: `feed ${seq}` },
            options: {
                ack: room.receipt === 'leader' ? 'group-leader' : 'receiver',
                reliability: 'at-least-once',
                ttlMs: 60_000,
                traceId: `trace-feed-${seq}`,
                orderingKey: 'feed-track',
                seq,
                qos: { ack: { algo: room.receipt } }
            }
        }),
        'hold'
    );
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    const isSent = (peerId: string) => readCopies(room.origin.channels[peerId]!.sent, admitted.message) > 0;
    await drainUntil(() => room.layout.a!.every(isSent));
    return admitted.message;
}

/** c, not subscribed, passes over the message at `seq`, and subscribes after it. */
async function passOverThenSubscribe(room: Room, seq: number): Promise<ALMessage> {
    const passedOver = await send(room, seq);
    await exchangeFor(room, SETTLE_MS, () => true);
    room.topicsOfC.push(PUBLICATION_TOPIC_ID);
    return passedOver;
}

/** Each link carries what it holds since the last exchange; a copy to c that `reachesC` refuses is lost. */
async function exchange(room: Room, reachesC: (copy: ALMessage) => boolean): Promise<void> {
    await carryDown(room, reachesC);
    await carryUp(room);
}

async function carryDown(room: Room, reachesC: (copy: ALMessage) => boolean): Promise<void> {
    for (const [upperPeerId, lowerPeerIds] of Object.entries(room.layout)) {
        for (const lowerPeerId of lowerPeerIds) {
            const down = await takeUncarried(room, upperPeerId, lowerPeerId);
            await room.players[lowerPeerId]!.receiveEach(down.filter((copy) => lowerPeerId !== 'c' || reachesC(copy)), upperPeerId);
        }
    }
}

async function carryUp(room: Room): Promise<void> {
    for (const [upperPeerId, lowerPeerIds] of Object.entries(room.layout).reverse()) {
        for (const lowerPeerId of lowerPeerIds) {
            const up = await takeUncarried(room, lowerPeerId, upperPeerId);
            if (upperPeerId !== 'a') {
                await room.players[upperPeerId]!.receiveEach(up, lowerPeerId);
                continue;
            }
            for (const answer of up) {
                expect(decodeALControlMessage(answer).right).toBeDefined();
                await room.origin.manager.acceptControlMessage(answer);
            }
        }
    }
}

async function takeUncarried(room: Room, fromPeerId: string, toPeerId: string): Promise<readonly ALMessage[]> {
    const link = `${fromPeerId}>${toPeerId}`;
    const sent = await readLink(room, fromPeerId, toPeerId);
    const uncarried = sent.slice(room.carried.get(link) ?? 0);
    room.carried.set(link, sent.length);
    return uncarried;
}

async function readLink(room: Room, fromPeerId: string, toPeerId: string): Promise<readonly ALMessage[]> {
    return fromPeerId === 'a' ? room.origin.channels[toPeerId]!.sent : await room.players[fromPeerId]!.readSent(toPeerId);
}

async function exchangeFor(room: Room, milliseconds: number, reachesC: (copy: ALMessage) => boolean): Promise<void> {
    for (let passed = 0; passed < milliseconds; passed += STEP_MS) {
        await exchange(room, reachesC);
        await advanceSettlingWebCrypto(STEP_MS);
    }
}

/** How often `message` was put on the link to c so far. */
async function countCopiesToC(room: Room, message: ALMessage): Promise<number> {
    return readCopies(await readLink(room, room.layout.a!.includes('c') ? 'a' : 'b', 'c'), message);
}

/** The sender's handle for `message`, as its RTC lane's settlements leave it. */
function readHandle(room: Room, message: ALMessage) {
    return room.origin.settlements.filter((settlement) => settlement.msgId === message.id.msgId).reduce(
        computeALDeliveryLifecycle,
        createInitialALDeliveryLifecycle({
            msgId: message.id.msgId,
            typeId: message.payload.typeId,
            ackMode: room.receipt === 'leader' ? 'group-leader' : 'receiver',
            receiptAlgo: room.receipt,
            expiresAtMs: message.constraints?.expiresAtMs,
            submittedAtMs: Date.now()
        })
    );
}
