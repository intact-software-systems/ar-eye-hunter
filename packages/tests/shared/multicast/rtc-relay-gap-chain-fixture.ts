import { vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALAdmissionMemoryState } from '@shared/alm/al-admission-backend.ts';
import type { ALOutboundControlAdmissionResult } from '@shared/alm/outbound/control/read-al-outbound-recipient-proof.ts';
import { toALOutboundReceiptClasses } from '@shared/alm/outbound/control/to-al-outbound-receipt-classes.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import type { GroupPublicationTopicPermissions } from '@shared/api/group-publication/group-publication-grants.ts';
import { importEcdsaP256PublicKey } from '@shared/signature/ecdsa-p256-signature.ts';

import { drainUntil } from '../advance-until.ts';
import { InboundTestReceiptSignatures } from '../alm/inbound-runtime-test-fixture.ts';
import { toSlowlySigningPublicationCrypto, type AvailablePublicationCrypto } from '../signature/publication-crypto-fixtures.ts';
import type { SessionNextHops } from './rtc-layout-mesh-fixture.ts';
import {
    PUBLICATION_TOPIC_ID,
    PUBLISH_AND_SUBSCRIBE,
    PUBLISH_ONLY,
    SUBSCRIBE_ONLY
} from './rtc-publication-proof-fixtures.ts';
import {
    createChainHop,
    createOriginRelayChain,
    deliverEach,
    publishOrderedFromOrigin,
    toGrantsSnapshot,
    type ChainHopInput,
    type OriginRelayChain
} from './rtc-relay-chain-test-support.ts';
import { createObservedVolatileInboundPair, type RtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';
import { createRtcTopicSubscriptionsFixture } from './rtc-topic-subscription-reader-fixtures.ts';

export type ChainGrants = Readonly<Record<string, GroupPublicationTopicPermissions>>;

/** The origin `a`, its publish-only relay `r` and the subscribed leaf `c`, with `a`'s copies of seq 1..3 to `r`. */
export interface GapChain {
    readonly chain: OriginRelayChain;
    readonly relay: RtcRelayOverlayFixture;
    /** The relay `b` a reshape parents the leaf on, which never carried the track; absent, none. */
    readonly secondRelay: RtcRelayOverlayFixture | undefined;
    /** The relay `u` beside them; absent, none. */
    readonly thirdRelay: RtcRelayOverlayFixture | undefined;
    /** The relay `y` beside them; absent, none. */
    readonly fourthRelay: RtcRelayOverlayFixture | undefined;
    readonly leaf: RtcRelayOverlayFixture;
    /** The relay session's inbound rows. */
    readonly relayRows: ALAdmissionMemoryState;
    readonly frames: readonly ALMessage[];
    /** Every signature the relays' and the leaf's pages started, which a drain waits for before it calls the chain quiet. */
    readonly receiptSignatures: InboundTestReceiptSignatures;
}

/** Every track of the chain is `at-least-once`, so the origin repairs it whatever receipt it asks for. */
interface GapChainInput {
    readonly ack: 'none' | 'receiver';
    /** The relay's children; absent, the leaf alone. */
    readonly relayChildPeerIds?: readonly string[];
    /** The grants the origin's room holds as it freezes a sequence; absent, the chain's own for every sequence. */
    readonly grantsBySeq?: Readonly<Record<number, ChainGrants>>;
    /** How long a sequence lives; absent, the origin's own 30 s for every sequence. */
    readonly ttlMsBySeq?: Readonly<Record<number, number>>;
    /** The leaf's open edges, its starting layout and its overlap; absent, its edge to the relay alone. */
    readonly leaf?: Pick<ChainHopInput, 'neighbourPeerIds' | 'initialOverlay' | 'replacedLayoutOverlapMs'>;
    /**
     * `refused`: the leaf's page refuses every signature it is asked for; `slowly`: each of its signatures settles
     * `SLOW_SIGN_MS` of real time late; absent, it signs with its key at once.
     */
    readonly leafSigning?: 'refused' | 'slowly';
    /** The origin's starting layout; absent, its one next hop `r` and no adjacency. */
    readonly originLayout?: SessionNextHops;
    /** A second subscriber `d`, frozen into every sequence's audience beside the leaf; absent, the leaf alone. */
    readonly secondSubscriber?: true;
    /** The layout the relay holds accepted from the start; absent, its edges and no adjacency. */
    readonly relayLayout?: OverlayInfo;
    /** The second relay `b`, in the room from the start; absent, the chain `a`, `r`, `c` alone. */
    readonly secondRelay?: Pick<ChainHopInput, 'neighbourPeerIds' | 'initialOverlay'>;
    /** A third publish-only relay `u` beside `b`, in the room from the start; absent, none. */
    readonly thirdRelay?: Pick<ChainHopInput, 'neighbourPeerIds' | 'initialOverlay'>;
    /** The third relay `u` also subscribes, so it is frozen into every sequence's audience; absent, it only relays. */
    readonly thirdRelaySubscribes?: true;
    /** A fourth publish-only relay `y`, in the room from the start; absent, none. */
    readonly fourthRelay?: Pick<ChainHopInput, 'neighbourPeerIds' | 'initialOverlay'>;
}

/** The frames each link had carried when they were read. */
interface ChainLinks {
    readonly originToRelay: number;
    readonly relayToLeaf: number;
    readonly leafToRelay: number;
    readonly relayToOrigin: number;
}

/** The publish-only relay `r` is frozen into nothing: only the leaf `c` subscribes. */
export const GRANTS: ChainGrants = { a: PUBLISH_AND_SUBSCRIBE, r: PUBLISH_ONLY, c: SUBSCRIBE_ONLY };

export const RELAY_NAMESPACE = 'relay-gap-repair';

const CHAIN_STEP_MS = 250;

/** Longer than a drain's quiet turns: WebCrypto signs on no turn of the event loop, late on a loaded machine. */
const SLOW_SIGN_MS = 20;

/** Real event-loop turns in a row that change nothing before a drain calls the chain quiet. */
const QUIET_TURNS = 5;

/** The most real event-loop turns one drain may run before the chain counts as spinning. */
const QUIET_MAX_TURNS = 200;

/** One link of the chain: `from` sends `toPeerId`, the session `to`, which receives each copy from `fromPeerId`. */
export interface PassDownInput {
    readonly from: RtcRelayOverlayFixture;
    readonly toPeerId: string;
    readonly to: RtcRelayOverlayFixture;
    readonly fromPeerId: string;
    /** How many copies `from` has sent `toPeerId` before `to` receives them. */
    readonly count: number;
}

/** `to` receives every copy `from` sends it, once `from` has sent `count`. */
export async function passDown(link: PassDownInput): Promise<void> {
    await drainUntil(async () => (await link.from.readSent(link.toPeerId)).length >= link.count);
    await deliverEach(await link.from.readSent(link.toPeerId), link.to, link.fromPeerId);
}

export async function createGapChain(input: GapChainInput): Promise<GapChain> {
    const chain = input.secondRelay === undefined
        ? await createOriginRelayChain(GRANTS)
        : await createOriginRelayChain(
            {
                ...GRANTS,
                b: PUBLISH_ONLY,
                ...(input.secondSubscriber ? { d: SUBSCRIBE_ONLY } : {}),
                ...(input.thirdRelay === undefined ? {} : { u: input.thirdRelaySubscribes ? PUBLISH_AND_SUBSCRIBE : PUBLISH_ONLY }),
                ...(input.fourthRelay === undefined ? {} : { y: PUBLISH_ONLY })
            },
            [
                'a',
                'r',
                'b',
                'c',
                ...(input.secondSubscriber ? ['d'] : []),
                ...(input.thirdRelay === undefined ? [] : ['u']),
                ...(input.fourthRelay === undefined ? [] : ['y'])
            ],
            input.originLayout
        );
    const pair = createObservedVolatileInboundPair(RELAY_NAMESPACE);
    const receiptSignatures = new InboundTestReceiptSignatures();
    const createHop = (hop: ChainHopInput & { readonly publicationCrypto?: AvailablePublicationCrypto; }) =>
        createChainHop(chain, {
            ...hop,
            publicationCrypto: receiptSignatures.toObservedPublicationCrypto(hop.publicationCrypto ?? chain.keys[hop.selfPeerId]!)
        });
    const relay = createHop({
        selfPeerId: 'r',
        neighbourPeerIds: ['a', ...(input.relayChildPeerIds ?? ['c'])],
        inboundVolatileStores: pair.stores,
        initialOverlay: input.relayLayout
    });
    const secondRelay = input.secondRelay === undefined ? undefined : createHop({ selfPeerId: 'b', ...input.secondRelay });
    const thirdRelay = input.thirdRelay === undefined ? undefined : createHop({
        selfPeerId: 'u',
        ...input.thirdRelay,
        topicSubscriptions: input.thirdRelaySubscribes ? createRtcTopicSubscriptionsFixture([PUBLICATION_TOPIC_ID]) : undefined
    });
    const fourthRelay = input.fourthRelay === undefined ? undefined : createHop({ selfPeerId: 'y', ...input.fourthRelay });
    const leaf = createHop({
        selfPeerId: 'c',
        publicationCrypto: await toLeafCrypto(chain.keys.c!, input.leafSigning),
        neighbourPeerIds: input.leaf?.neighbourPeerIds ?? ['r'],
        initialOverlay: input.leaf?.initialOverlay,
        replacedLayoutOverlapMs: input.leaf?.replacedLayoutOverlapMs,
        topicSubscriptions: createRtcTopicSubscriptionsFixture([PUBLICATION_TOPIC_ID])
    });
    const frames: ALMessage[] = [];
    let snapshot = chain.snapshot;
    for (const seq of [1, 2, 3]) {
        const grants = input.grantsBySeq?.[seq];
        if (grants !== undefined) {
            snapshot = toGrantsSnapshot(chain.snapshot, chain.snapshot.group.snapshotVersion + seq, grants);
            chain.origin.groups.accept('room', snapshot);
        }
        frames.push(
            await publishOrderedFromOrigin({
                origin: chain.origin,
                seq,
                ack: input.ack,
                reliability: 'at-least-once',
                ttlMs: input.ttlMsBySeq?.[seq]
            })
        );
    }
    // The relay and the leaf hold the room the origin froze its last sequence in.
    relay.acceptSnapshot(snapshot);
    secondRelay?.acceptSnapshot(snapshot);
    thirdRelay?.acceptSnapshot(snapshot);
    fourthRelay?.acceptSnapshot(snapshot);
    leaf.acceptSnapshot(snapshot);
    return { chain, relay, secondRelay, thirdRelay, fourthRelay, leaf, relayRows: pair.state, frames, receiptSignatures };
}

async function toLeafCrypto(crypto: AvailablePublicationCrypto, signing: GapChainInput['leafSigning']): Promise<AvailablePublicationCrypto> {
    switch (signing) {
        case undefined:
            return crypto;
        case 'refused':
            return await toSigningRefusedCrypto(crypto);
        case 'slowly':
            return toSlowlySigningPublicationCrypto(crypto, SLOW_SIGN_MS);
    }
}

/** `crypto` whose private key is its public one: the page verifies as before, and every signature it makes fails. */
async function toSigningRefusedCrypto(crypto: AvailablePublicationCrypto): Promise<AvailablePublicationCrypto> {
    const publicKey = (await importEcdsaP256PublicKey(crypto.subtle, crypto.keyPair.publicJwk)).right!;
    return { ...crypto, keyPair: { ...crypto.keyPair, privateKey: publicKey } };
}

/** The relay receives the origin's copies of `seqs`; any other is lost on `a→r`. */
export async function forwardTrack(gap: GapChain, seqs: readonly number[]): Promise<void> {
    for (const seq of seqs) {
        await gap.relay.receive(gap.frames[seq - 1]!, 'a');
    }
    const owedToLeaf = seqs.filter((seq) => isFrozenFor(gap.frames[seq - 1]!, 'c'));
    await drainUntil(async () => {
        const forwardedSeqs = (await gap.relay.readSent('c')).map((copy) => copy.ordering?.seq);
        return owedToLeaf.every((seq) => forwardedSeqs.includes(seq));
    });
}

function isFrozenFor(frame: ALMessage, peerId: string): boolean {
    return frame.targets?.mode === 'multicast' && frame.targets.recipientPeerIds?.includes(peerId) === true;
}

/** The leaf receives the relay's forwards of `seqs`; any other is lost on `r→c`. */
export async function receiveAtLeaf(gap: GapChain, seqs: readonly number[]): Promise<void> {
    for (const copy of await gap.relay.readSent('c')) {
        if (seqs.includes(copy.ordering?.seq ?? 0)) {
            await gap.leaf.receive(copy, 'r');
        }
    }
}

/** The origin's repair copies reach the relay, and the relay's forwards since then reach the leaf. */
export async function repairThroughRelay(gap: GapChain): Promise<void> {
    const toRelay = gap.chain.origin.channels.r!.sent;
    await drainUntil(() => toRelay.length > gap.frames.length);
    const forwardedBefore = (await gap.relay.readSent('c')).length;
    await deliverEach(toRelay.slice(gap.frames.length), gap.relay, 'a');
    await drainUntil(async () => (await gap.relay.readSent('c')).length > forwardedBefore);
    await deliverEach((await gap.relay.readSent('c')).slice(forwardedBefore), gap.leaf, 'r');
    await drainUntil(() => gap.leaf.delivered.length >= gap.frames.length);
}

/** Feeds the relay's controls to the origin; each NACK's admission outcome, keyed by its reason. */
export async function acceptAtOrigin(
    gap: GapChain,
    controls: readonly ALMessage[]
): Promise<ReadonlyMap<string, ALOutboundControlAdmissionResult['kind']>> {
    const outcomes = new Map<string, ALOutboundControlAdmissionResult['kind']>();
    for (const control of controls) {
        const result = await gap.chain.origin.manager.acceptControlMessage(control);
        const parsed = decodeALControlMessage(control).right;
        if (parsed?.type === 'nack') {
            outcomes.set(parsed.payload.reason, result.kind);
        }
    }
    await vi.advanceTimersByTimeAsync(0);
    return outcomes;
}

/** How many frames each link of the chain had carried, so a later step reads only what crossed it since. */
export async function readChainLinks(gap: GapChain): Promise<ChainLinks> {
    return {
        originToRelay: gap.chain.origin.channels.r!.sent.length,
        relayToLeaf: (await gap.relay.readSent('c')).length,
        leafToRelay: (await gap.leaf.readSent('r')).length,
        relayToOrigin: (await gap.relay.readSent('a')).length
    };
}

/**
 * Moves the clock `ms` forward in 250 ms steps, draining the chain at every step until it is quiet. A step does not jump
 * to the next fake timer: the relay's durable and volatile inbound lanes share one engine, whose probes report ready
 * now while the rotation has another status page to read, so it re-arms at no delay and the next timer is always 1 ms
 * away. That busy poll is on `main` and is fixed on its own.
 */
export async function advanceChainBy(gap: GapChain, ms: number): Promise<void> {
    for (let advanced = 0; advanced < ms; advanced += CHAIN_STEP_MS) {
        await vi.advanceTimersByTimeAsync(Math.min(CHAIN_STEP_MS, ms - advanced));
        await drainChainUntilQuiet(gap);
    }
}

/**
 * Runs the chain's due work, one real event-loop turn at a time, until `QUIET_TURNS` turns in a row change nothing.
 * A turn that left a signature pending is not quiet, once it settled: WebCrypto signs on no turn of the event loop,
 * and the control it signs is written after it. A chain still busy after `QUIET_MAX_TURNS` turns fails the test,
 * naming the clock it spun at.
 */
export async function drainChainUntilQuiet(gap: GapChain): Promise<void> {
    let activity = readChainActivity(gap);
    let quietTurns = 0;
    for (let turn = 0; quietTurns < QUIET_TURNS; turn++) {
        if (turn === QUIET_MAX_TURNS) {
            throw new Error(`The chain was still busy after ${QUIET_MAX_TURNS} turns at ${new Date().toISOString()}`);
        }
        await drainUntil(() => false, 1);
        const signed = await gap.receiptSignatures.settle();
        const next = readChainActivity(gap);
        quietTurns = !signed && next === activity ? quietTurns + 1 : 0;
        activity = next;
    }
}

/** A count that grows with every step any session takes: its events, its deliveries and the origin's sends. */
function readChainActivity(gap: GapChain): number {
    const sessions = [gap.relay, gap.secondRelay, gap.thirdRelay, gap.fourthRelay, gap.leaf].filter((session) => session !== undefined);
    const { origin } = gap.chain;
    return origin.diagnostics.length + origin.settlements.length +
        Object.values(origin.channels).reduce((sent, channel) => sent + channel.sent.length, 0) +
        sessions.reduce(
            (steps, session) => steps + session.diagnostics.length + session.outboundDiagnostics.length + session.delivered.length,
            0
        );
}

/** The recipients the origin's receipt row for `message` still owes; undefined when it holds no row. */
export async function readOriginUnconfirmed(gap: GapChain, message: ALMessage): Promise<readonly string[] | undefined> {
    const receipt = await gap.chain.origin.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId });
    return receipt === undefined ? undefined : toALOutboundReceiptClasses(receipt).unconfirmedPeerIds;
}

/** Feeds each of `controls` to the origin in order, running the work each one queued; each one's admission outcome. */
export async function acceptEachAtOrigin(
    gap: GapChain,
    controls: readonly ALMessage[]
): Promise<ReadonlyMap<ALMessage, ALOutboundControlAdmissionResult['kind']>> {
    const outcomes = new Map<ALMessage, ALOutboundControlAdmissionResult['kind']>();
    for (const control of controls) {
        outcomes.set(control, (await gap.chain.origin.manager.acceptControlMessage(control)).kind);
        await drainChainUntilQuiet(gap);
    }
    return outcomes;
}

/** Each inbound admission of `msgId` at the session, as its outcome and reason. */
export function readAdmissionOutcomes(fixture: RtcRelayOverlayFixture, msgId: string): readonly (readonly [string, string])[] {
    return fixture.diagnostics.flatMap((event) => event.kind === 'admission-outcome' && event.msgId === msgId ? [[event.outcome, event.reason] as const] : []);
}
