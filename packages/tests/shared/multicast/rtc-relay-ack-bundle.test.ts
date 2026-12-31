import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { toALAckBundles } from '@shared/al-contracts/ack-bundle/al-ack-bundle.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { createDefaultInMemoryALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { WebRtcOverlayMulticastManager } from '@shared/multicast/web-rtc-overlay-multicast-manager.ts';

import { signTestALReceiptControl, toTestSignatureProof } from '../../al-control-test-payloads.ts';
import {
    acceptEach,
    readReceipt,
    sendFrozenReceipted,
    toChildAckControl,
    toControlMessage
} from './receipt-proof/rtc-receipt-forgery-test-support.ts';
import { createOriginRelayChain, toControlTuples } from './rtc-relay-chain-test-support.ts';
import { createRtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';

const MARK_MS = 25;
const LEAVES = ['b', 'c', 'd'] as const;
const COUNTED = ['r', ...LEAVES];

describe('a relay that puts the ACKs of one answer in one frame', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('answers a repeat of its parent in one frame, which alone completes the receipt when all before were lost', async () => {
        const { origin, relay, message, leafAcks } = await createAnsweringRelay();
        for (const ack of leafAcks) {
            await relay.receive(ack, ack.id.senderId);
        }
        const lostAnswers = await relay.readSent('a');
        const lostFrames = relay.getSentFrames('a').length;

        await relay.receive(origin.channels.r!.sent[0]!, 'a');

        const answer = (await relay.readSent('a')).slice(lostAnswers.length);
        expect(relay.getSentFrames('a').length - lostFrames).toBe(1);
        expect(answer.map((ack) => parseALControlMessage(ack)?.type)).toEqual(['ack', 'ack', 'ack', 'ack']);
        await acceptEach(origin, answer);
        expect([...(await readReceipt(origin, message))?.ackedPeerIds ?? COUNTED].sort()).toEqual([...COUNTED].sort());
        expect(origin.settlements.at(-1)).toMatchObject({ kind: 'acknowledgement', complete: true });
    });

    it('passes on each ACK of a child\'s frame as signed, and the origin refuses only the forged one', async () => {
        const { origin, relay, message, leafAcks: [own, ...others] } = await createAnsweringRelay();
        const forged = toControlMessage({
            type: 'ack',
            payload: {
                ...toChildAckControl({ msgId: message.id.msgId, fromPeerId: 'b', logicalRecipientPeerId: 'd' }).payload,
                proof: toTestSignatureProof(1)
            }
        } as ReturnType<typeof toChildAckControl>, 'forged');
        const fromB = [own!, toReadressed(others[0]!, 'b'), forged];
        const frames = toALAckBundles(fromB);
        expect(frames).toHaveLength(1);

        await relay.receive(frames[0]!, 'b');
        await acceptEach(origin, await relay.readSent('a'));

        expect(toControlTuples(await relay.readSentControls('a'))).toEqual(expect.arrayContaining([
            ['ack', 'b', 'delivered'],
            ['ack', 'c', 'delivered'],
            ['ack', 'd', 'delivered']
        ]));
        const { ackedPeerIds } = (await readReceipt(origin, message))!;
        expect(ackedPeerIds).toEqual(expect.arrayContaining(['b', 'c']));
        expect(ackedPeerIds).not.toContain('d');
    });

    it('puts ACKs that reach it a few milliseconds apart in one frame', async () => {
        const { relay, leafAcks: [first, second] } = await createAnsweringRelay();
        await relay.readSent('a');
        await vi.advanceTimersByTimeAsync(MARK_MS - Date.now() % MARK_MS + 1);
        const before = relay.getSentFrames('a').length;

        await relay.receive(first!, 'b');
        vi.setSystemTime(Date.now() + 6);
        await relay.receive(second!, 'c');
        await vi.advanceTimersByTimeAsync(MARK_MS);

        expect(toControlTuples(await relay.readSentControls('a')).slice(-2).toSorted())
            .toEqual([['ack', 'b', 'delivered'], ['ack', 'c', 'delivered']]);
        expect(relay.getSentFrames('a').length - before).toBe(1);
    });

    it('puts the ACKs of two frames that reach it within one mark in one frame', async () => {
        const { relay, leafAcks: [own, other, third] } = await createAnsweringRelay();
        await relay.readSent('a');
        await vi.advanceTimersByTimeAsync(MARK_MS - Date.now() % MARK_MS + 1);
        const before = relay.getSentFrames('a').length;

        const [frame] = toALAckBundles([own!, toReadressed(other!, 'b')]);
        await relay.receive(frame!, 'b');
        await relay.receive(third!, 'd');
        await vi.advanceTimersByTimeAsync(MARK_MS);

        expect(relay.getSentFrames('a').length - before).toBe(1);
        expect(toControlTuples(await relay.readSentControls('a')).slice(-3).toSorted())
            .toEqual([['ack', 'b', 'delivered'], ['ack', 'c', 'delivered'], ['ack', 'd', 'delivered']]);
    });

    it('offers its sending side every ACK of a frame, also when it cannot take one', async () => {
        const { relay, leafAcks: [own, other] } = await createAnsweringRelay();
        const offered: string[] = [];
        const accept = WebRtcOverlayMulticastManager.prototype.acceptControlMessage;
        vi.spyOn(WebRtcOverlayMulticastManager.prototype, 'acceptControlMessage').mockImplementation(async function (this: WebRtcOverlayMulticastManager, msg) {
            offered.push(readRecipient(msg));
            if (offered.length === 1) {
                throw new Error('The first ACK finds the sending side unable to take it');
            }
            return await accept.call(this, msg);
        });
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const [frame] = toALAckBundles([own!, toReadressed(other!, 'b')]);

        await relay.receive(frame!, 'b').catch(() => undefined);

        expect(offered).toEqual(['b', 'c']);
    });

    it('tells the sender of a frame when the sending side holds another control under the name of one of its ACKs', async () => {
        const { relay, leafAcks: [own, other] } = await createAnsweringRelay();
        const offered: string[] = [];
        vi.spyOn(WebRtcOverlayMulticastManager.prototype, 'acceptControlMessage').mockImplementation(async (msg) => {
            offered.push(readRecipient(msg));
            return offered.length === 1
                ? { kind: 'rejected', reason: 'held by another', senderNack: 'identity-conflict' }
                : { kind: 'not-handled' };
        });
        const [frame] = toALAckBundles([own!, toReadressed(other!, 'b')]);

        await relay.receive(frame!, 'b');

        expect(offered).toEqual(['b', 'c']);
        expect((await relay.readSentControls('b')).map((control) => control.type === 'nack' && control.payload.reason))
            .toContain('identity-conflict');
    });

    it('offers its sending side a parked frame again when its retry was interrupted, so its own copy ends confirmed', async () => {
        const inboundStores = createDefaultInMemoryALInboundRuntimeStores();
        const { origin, relay, message, frame } = await createRelayAboveRelay(inboundStores);
        const { admissionStore } = inboundStores;
        const commitBundle = admissionStore.commitBundle.bind(admissionStore);
        vi.spyOn(admissionStore, 'commitBundle').mockResolvedValueOnce('conflict').mockImplementation(commitBundle);
        const accept = WebRtcOverlayMulticastManager.prototype.acceptControlMessage;
        const offered: string[] = [];
        vi.spyOn(WebRtcOverlayMulticastManager.prototype, 'acceptControlMessage').mockImplementation(async function (this: WebRtcOverlayMulticastManager, msg) {
            if (msg.id.senderId === 'b') {
                offered.push(readRecipient(msg));
                if (offered.length <= 3) {
                    throw new Error('interrupted');
                }
            }
            return await accept.call(this, msg);
        });
        vi.spyOn(console, 'error').mockImplementation(() => {});

        await relay.receive(frame, 'b');
        await vi.advanceTimersByTimeAsync(MARK_MS);
        await acceptEach(origin, await relay.readSent('a'));
        // What the frame says went up with the commit, so the interruption never reaches the author.
        expect(origin.settlements.at(-1)).toMatchObject({ msgId: message.id.msgId, kind: 'acknowledgement', complete: true });
        await vi.advanceTimersByTimeAsync(12_000);

        expect(offered).toEqual(['c', 'd', 'b', 'c', 'd', 'b']);
        expect(relay.outboundSettlements.map(({ kind }) => kind)).not.toContain('receipt-exhausted');
        expect(relay.outboundSettlements).toContainEqual(expect.objectContaining({ kind: 'acknowledgement', complete: true }));
    });

    it('takes nothing from a frame that names another sender than its channel', async () => {
        const { relay, leafAcks: [own, other] } = await createAnsweringRelay();
        const [frame] = toALAckBundles([own!, toReadressed(other!, 'b')]);
        const before = (await relay.readSent('a')).length;

        await relay.receive(frame!, 'c');

        expect((await relay.readSent('a')).length).toBe(before);
        await relay.receive(frame!, 'b');
        expect((await relay.readSent('a')).length).toBe(before + 2);
    });
});

/** The origin `a`, its relay `r`, and what the leaves below it sign about `a`'s message, not delivered yet. */
async function createAnsweringRelay() {
    const chain = await createOriginRelayChain({}, ['a', ...COUNTED]);
    const { origin, keys } = chain;
    const relay = createRtcRelayOverlayFixture({
        selfPeerId: 'r',
        snapshot: chain.snapshot,
        neighbourPeerIds: ['a', ...LEAVES],
        publicationCrypto: keys.r
    });
    const message = await sendFrozenReceipted(origin, 'bundled', COUNTED);
    await relay.receive(origin.channels.r!.sent[0]!, 'a');
    const leafAcks = await Promise.all(LEAVES.map(async (leaf) =>
        toControlMessage(
            await signTestALReceiptControl(
                keys[leaf]!,
                toChildAckControl({ msgId: message.id.msgId, fromPeerId: leaf, logicalRecipientPeerId: leaf })
            ),
            'own'
        )
    ));
    return { origin, relay, message, leafAcks };
}

/** `r` between the origin `a` and a relay `b`, whose one frame ends its hop and speaks for `c` and `d` below it. */
async function createRelayAboveRelay(inboundStores: ALInboundRuntimeStores) {
    const { origin, keys, snapshot } = await createOriginRelayChain({}, ['a', ...COUNTED]);
    const relay = createRtcRelayOverlayFixture({
        selfPeerId: 'r',
        snapshot,
        neighbourPeerIds: ['a', 'b'],
        publicationCrypto: keys.r,
        inboundStores
    });
    const message = await sendFrozenReceipted(origin, 'above', COUNTED);
    await relay.receive(origin.channels.r!.sent[0]!, 'a');
    const acks = await Promise.all((['c', 'd', 'b'] as const).map(async (recipient) => {
        const { payload } = toChildAckControl({ msgId: message.id.msgId, fromPeerId: recipient, logicalRecipientPeerId: recipient });
        const control = { type: 'ack', payload: { ...payload, status: recipient === 'b' ? 'subtree-complete' : 'delivered' } };
        const signed = await signTestALReceiptControl(keys[recipient]!, control as ReturnType<typeof toChildAckControl>);
        return toReadressed(toControlMessage(signed, 'own'), 'b');
    }));
    return { origin, relay, message, frame: toALAckBundles(acks)[0]! };
}

/** Whom an ACK speaks for. */
function readRecipient(msg: ALMessage): string {
    const control = parseALControlMessage(msg);
    return control?.type === 'ack' ? control.payload.logicalRecipientPeerId : 'no ACK';
}

/** The leaf's ACK as `viaPeerId` passes it on to `r`. */
function toReadressed(ack: ALMessage, viaPeerId: string): ALMessage {
    const { payload } = parseALControlMessage(ack) as ReturnType<typeof toChildAckControl>;
    return toControlMessage(
        { type: 'ack', payload: { ...payload, fromPeerId: viaPeerId } } as ReturnType<typeof toChildAckControl>,
        `via-${payload.logicalRecipientPeerId}`
    );
}
