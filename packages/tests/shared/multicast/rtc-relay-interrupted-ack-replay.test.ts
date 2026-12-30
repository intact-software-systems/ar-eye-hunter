import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createDefaultInMemoryALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { WebRtcOverlayMulticastManager } from '@shared/multicast/web-rtc-overlay-multicast-manager.ts';

import { signTestALReceiptControl } from '../../al-control-test-payloads.ts';
import {
    acceptEach,
    sendFrozenReceipted,
    toChildAckControl,
    toControlMessage
} from './receipt-proof/rtc-receipt-forgery-test-support.ts';
import { createOriginRelayChain } from './rtc-relay-chain-test-support.ts';
import { createRtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';

const RELAYED_MS = 25;
const RECEIPT_END_MS = 12_000;

describe('a relay whose retry of a parked ACK was interrupted', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('offers its sending side the ACK again, so the copy it forwarded ends acknowledged', async () => {
        const inboundStores = createDefaultInMemoryALInboundRuntimeStores();
        const { origin, relay, message, leafAck } = await createForwardedReceipt(inboundStores);
        const { admissionStore } = inboundStores;
        const commitBundle = admissionStore.commitBundle.bind(admissionStore);
        vi.spyOn(admissionStore, 'commitBundle').mockResolvedValueOnce('conflict').mockImplementation(commitBundle);
        const accept = WebRtcOverlayMulticastManager.prototype.acceptControlMessage;
        const offered: ALMessage[] = [];
        vi.spyOn(WebRtcOverlayMulticastManager.prototype, 'acceptControlMessage')
            .mockImplementation(async function (this: WebRtcOverlayMulticastManager, msg) {
                if (msg.id.msgId === leafAck.id.msgId) {
                    offered.push(msg);
                    if (offered.length === 1) {
                        throw new Error('interrupted');
                    }
                }
                return await accept.call(this, msg);
            });
        vi.spyOn(console, 'error').mockImplementation(() => {});

        await relay.receive(leafAck, 'b');
        await vi.advanceTimersByTimeAsync(RELAYED_MS);
        await acceptEach(origin, await relay.readSent('a'));
        // The relayed ACK went up with the commit, so the interruption never reaches the author.
        expect(origin.settlements.at(-1)).toMatchObject({ msgId: message.id.msgId, kind: 'acknowledgement', complete: true });
        await vi.advanceTimersByTimeAsync(RECEIPT_END_MS);

        expect(relay.outboundSettlements.map(({ kind }) => kind)).not.toContain('receipt-exhausted');
        expect(relay.outboundSettlements).toContainEqual(expect.objectContaining({ kind: 'acknowledgement', complete: true }));
        expect(offered.length).toBeGreaterThan(1);
    });
});

/** A receipted send of `a` that `r` took and forwarded to the leaf `b`, and the ACK `b` signs for it. */
async function createForwardedReceipt(inboundStores: ReturnType<typeof createDefaultInMemoryALInboundRuntimeStores>) {
    const { origin, keys, snapshot } = await createOriginRelayChain({}, ['a', 'r', 'b']);
    const relay = createRtcRelayOverlayFixture({
        selfPeerId: 'r',
        snapshot,
        neighbourPeerIds: ['a', 'b'],
        publicationCrypto: keys.r,
        inboundStores
    });
    const message = await sendFrozenReceipted(origin, 'interrupted', ['r', 'b']);
    await relay.receive(origin.channels.r!.sent[0]!, 'a');
    const control = toChildAckControl({ msgId: message.id.msgId, fromPeerId: 'b', logicalRecipientPeerId: 'b' });
    const leafAck = toControlMessage(await signTestALReceiptControl(keys.b!, control), 'own');
    return { origin, relay, message, leafAck };
}
