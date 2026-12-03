import { describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALQosPolicyRequest } from '@shared/al-contracts/al-policy.ts';

import {
    createOriginReceiverMulticast,
    createRtcOriginOverlayFixture,
    enqueueAndDrain,
    toOriginFrozenTargets,
    useFakeClock,
    type RtcOriginOverlayFixture
} from '../rtc-origin-overlay-fixture.ts';
import { createChainHop, createRelayChain, toControlTuples, type RelayChain } from '../rtc-relay-chain-test-support.ts';
import type { RtcRelayOverlayFixture } from '../rtc-relay-overlay-fixture.ts';

const FORGED_RESOURCE = JSON.stringify({ text: 'forged by b' });

/** The origin `a`, the forger `b` and the recipient `c`, each with its own registered key. */
interface DowngradeRoom {
    readonly chain: RelayChain;
    readonly origin: RtcOriginOverlayFixture;
    readonly recipient: RtcRelayOverlayFixture;
}

/**
 * S1 and S2 (D759): every RTC room copy must carry its origin's proof, whatever receipt it asks. A forger's copy that
 * takes a receipted send's id and asks no receipt is unsigned, so the first hop refuses it `missing-proof`: it admits
 * nothing under the id, takes no sequence or supersedence key, and the origin's signed copy that follows is delivered
 * and answered as a first copy.
 */
describe('a forged unreceipted copy before the origin\'s receipted one (S1, S2)', () => {
    useFakeClock();

    it('refuses the forged copy that took an ordered send\'s sequence, and delivers the origin\'s copy in order, acknowledged', async () => {
        const room = await createDowngradeRoom();
        const originCopy = await sendFromOrigin(room, 'ordered', {}, { orderingKey: 'chat', seq: 1 });

        await room.recipient.receive(toDowngradedCopy(originCopy), 'b');
        await room.recipient.receive(originCopy, 'a');
        await acceptEach(room.origin, await room.recipient.readSent('a'));
        await vi.advanceTimersByTimeAsync(30_000);

        expect(readAdmissionReasons(room.recipient)).toEqual(['unauthorized: missing-proof', 'admitted']);
        expect(readDeliveredResources(room.recipient)).toEqual([originCopy.payload.resource]);
        expect(room.recipient.delivered.map((message) => message.ordering?.seq)).toEqual([1]);
        expect(toControlTuples(await room.recipient.readSentControls('b'))).toEqual([]);
        expect(toControlTuples(await room.recipient.readSentControls('a'))).toEqual([['ack', 'c', 'delivered']]);
        expect(readConfirmed(room.origin, originCopy)).toBe(true);
        // Only the forger `b`, which the origin froze into the audience too, never answers: `c` stays confirmed.
        expect(room.origin.settlements.filter((settlement) => settlement.kind === 'receipt-exhausted')).toMatchObject([
            { msgId: originCopy.id.msgId, confirmedPeerIds: ['c'], unconfirmedPeerIds: ['b'] }
        ]);
    });

    it('refuses the forged copy that took a superseding send\'s key, and delivers and confirms the origin\'s copy', async () => {
        const room = await createDowngradeRoom();
        const originCopy = await sendFromOrigin(room, 'superseding', {
            supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'board' } }
        });

        await room.recipient.receive(toDowngradedCopy(originCopy), 'b');
        await room.recipient.receive(originCopy, 'a');
        await acceptEach(room.origin, await room.recipient.readSent('a'));

        expect(readDeliveredResources(room.recipient)).toEqual([originCopy.payload.resource]);
        expect(readConfirmed(room.origin, originCopy)).toBe(true);
    });

    it('refuses a forged unreceipted copy that arrives after the origin\'s copy: neither delivered nor answered', async () => {
        const room = await createDowngradeRoom();
        const originCopy = await sendFromOrigin(room, 'reverse', {});

        await room.recipient.receive(originCopy, 'a');
        await room.recipient.receive(toDowngradedCopy(originCopy), 'b');

        expect(readDeliveredResources(room.recipient)).toEqual([originCopy.payload.resource]);
        expect(toControlTuples(await room.recipient.readSentControls('b'))).toEqual([]);
        expect(toControlTuples(await room.recipient.readSentControls('a'))).toEqual([['ack', 'c', 'delivered']]);
    });

    it.each(['hop', 'subtree'] as const)('refuses a forged copy before a signed %s receipted copy, which it then delivers', async (algo) => {
        const room = await createDowngradeRoom();
        const originCopy = await sendFromOrigin(room, `signed-${algo}`, { ack: { algo } });

        await room.recipient.receive(toDowngradedCopy(originCopy), 'b');
        await room.recipient.receive(originCopy, 'a');

        expect(originCopy.proof).toBeDefined();
        expect(readAdmissionReasons(room.recipient)).toEqual(['unauthorized: missing-proof', 'admitted']);
        expect(readDeliveredResources(room.recipient)).toEqual([originCopy.payload.resource]);
    });
});

describe('a relay that receives a forged unreceipted copy first (D759 limit 3)', () => {
    useFakeClock();

    // The relay refuses the forged copy and stores nothing under the id, so the origin's signed copy that follows is its
    // first admission: it delivers it, forwards it to its leaf with the origin's proof, and the leaf confirms it.
    it('forwards the origin\'s later signed copy to its leaf, which delivers and confirms it', async () => {
        const chain = await createRelayChain(['a', 'b', 'r', 'c'], {});
        const origin = createRtcOriginOverlayFixture({
            snapshot: chain.snapshot,
            nextHopPeerIds: ['r'],
            publicationCrypto: chain.keys.a
        });
        const relay = createChainHop(chain, { selfPeerId: 'r', neighbourPeerIds: ['a', 'b', 'c'] });
        const leaf = createChainHop(chain, { selfPeerId: 'c', neighbourPeerIds: ['r'] });
        const message = { ...createOriginReceiverMulticast('relayed-downgrade'), targets: toOriginFrozenTargets(['r', 'c'], 3) };
        expect((await enqueueAndDrain(origin.manager, message)).verdict.kind).toBe('admitted');
        const originCopy = origin.channels.r!.sent[0]!;

        await relay.receive(toDowngradedCopy(originCopy), 'b');
        await relay.receive(originCopy, 'a');
        for (const forwarded of await relay.readSent('c')) {
            await leaf.receive(forwarded, 'r');
        }
        for (const control of await leaf.readSent('r')) {
            await relay.receive(control, 'c');
        }
        await acceptEach(origin, await relay.readSent('a'));

        expect(readAdmissionReasons(relay)).toEqual(['unauthorized: missing-proof', 'admitted']);
        expect(readDeliveredResources(relay)).toEqual([originCopy.payload.resource]);
        expect((await relay.readSent('c')).map((copy) => copy.proof)).toEqual([originCopy.proof]);
        expect(readDeliveredResources(leaf)).toEqual([originCopy.payload.resource]);
        expect(toControlTuples(await leaf.readSentControls('r'))).toEqual([['ack', 'c', 'delivered']]);
        expect(origin.settlements.filter((settlement) => settlement.kind === 'acknowledgement').at(-1)).toMatchObject({
            confirmedRecipientPeerIds: expect.arrayContaining(['r', 'c']),
            complete: true
        });
    });
});

async function createDowngradeRoom(): Promise<DowngradeRoom> {
    const chain = await createRelayChain(['a', 'b', 'c'], {});
    const origin = createRtcOriginOverlayFixture({ snapshot: chain.snapshot, nextHopPeerIds: ['b', 'c'], publicationCrypto: chain.keys.a });
    const recipient = createChainHop(chain, { selfPeerId: 'c', neighbourPeerIds: ['a', 'b'] });
    return { chain, origin, recipient };
}

/** The origin's copy to `c` of a `receiver` room multicast frozen to `b` and `c`, with `qos` and `ordering` as given. */
async function sendFromOrigin(
    room: DowngradeRoom,
    resourceId: string,
    qos: ALQosPolicyRequest,
    ordering?: ALMessage['ordering']
): Promise<ALMessage> {
    const base = createOriginReceiverMulticast(resourceId);
    const message: ALMessage = {
        ...base,
        targets: toOriginFrozenTargets(['b', 'c'], 3),
        qos: { ...base.qos, ...qos },
        ...(ordering === undefined ? {} : { ordering })
    };
    expect((await enqueueAndDrain(room.origin.manager, message)).verdict.kind).toBe('admitted');
    return room.origin.channels.c!.sent[0]!;
}

/** The forger's copy: the origin's id, sender, audience and ordering, its own content, asking no receipt and unsigned. */
function toDowngradedCopy(originCopy: ALMessage): ALMessage {
    return {
        ...originCopy,
        payload: { ...originCopy.payload, resource: FORGED_RESOURCE },
        delivery: { reliability: 'best-effort', ack: 'none' },
        qos: { ...originCopy.qos, ack: undefined },
        proof: undefined
    };
}

async function acceptEach(origin: RtcOriginOverlayFixture, controls: readonly ALMessage[]): Promise<void> {
    for (const control of controls) {
        await origin.manager.acceptControlMessage(control);
    }
}

function readConfirmed(origin: RtcOriginOverlayFixture, message: ALMessage): boolean {
    return origin.settlements.some((settlement) =>
        settlement.kind === 'acknowledgement' && settlement.msgId === message.id.msgId &&
        settlement.confirmedRecipientPeerIds.includes('c')
    );
}

/** Each payload the session's application received, as the JSON string its envelope carries. */
function readDeliveredResources(fixture: RtcRelayOverlayFixture): readonly string[] {
    return fixture.delivered.map((message) => message.payload.resource);
}

/** The admission outcome of each data frame the session received, in arrival order. */
function readAdmissionReasons(fixture: RtcRelayOverlayFixture): readonly string[] {
    return fixture.diagnostics.flatMap((event) => event.kind === 'admission-outcome' && !event.typeId.startsWith('al.control.') ? [event.reason] : []);
}
