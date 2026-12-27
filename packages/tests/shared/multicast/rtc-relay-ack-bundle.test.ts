import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { toALAckBundles } from '@shared/al-contracts/al-ack-bundle.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';

import { signTestALReceiptControl, toTestSignatureProof } from '../../al-control-test-payloads.ts';
import {
    acceptEach,
    readReceipt,
    sendFrozenReceipted,
    toChildAckControl,
    toControlMessage
} from './receipt-proof/rtc-receipt-forgery-test-support.ts';
import { createChainHop, createOriginRelayChain, toControlTuples } from './rtc-relay-chain-test-support.ts';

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

    it('takes a child\'s frame apart: each ACK goes up as signed, and the origin refuses only the forged one', async () => {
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
    const relay = createChainHop(chain, { selfPeerId: 'r', neighbourPeerIds: ['a', ...LEAVES] });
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

/** The leaf's ACK as `viaPeerId` passes it on to `r`. */
function toReadressed(ack: ALMessage, viaPeerId: string): ALMessage {
    const { payload } = parseALControlMessage(ack) as ReturnType<typeof toChildAckControl>;
    return toControlMessage(
        { type: 'ack', payload: { ...payload, fromPeerId: viaPeerId } } as ReturnType<typeof toChildAckControl>,
        `via-${payload.logicalRecipientPeerId}`
    );
}
