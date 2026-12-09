import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { RtcCarrierGapAdmission } from '@shared/multicast/compute-rtc-outbound-carrier-availability.ts';

import { createOriginSnapshot, createRtcOriginOverlayFixture, ORIGIN_ROOM } from './rtc-origin-overlay-fixture.ts';

describe('the fallback carrier an RTC leg\'s admission records (P4)', () => {
    it.each([
        { carrierGap: 'hand-over' as RtcCarrierGapAdmission, fallbackCarrier: 'ws' },
        { carrierGap: 'hold' as RtcCarrierGapAdmission, fallbackCarrier: null }
    ])('records $fallbackCarrier for a leg admitted to $carrierGap a carrier gap', async ({ carrierGap, fallbackCarrier }) => {
        const fixture = createRtcOriginOverlayFixture({
            snapshot: createOriginSnapshot(['a', 'b', 'c'], 4),
            nextHopPeerIds: ['b', 'c']
        });
        const message = createDurableRoomMulticast(`leg-${carrierGap}`);

        const admitted = await fixture.manager.enqueueLegIfAbsent(message, carrierGap);

        expect(admitted.verdict.kind).toBe('admitted');
        const stored = await fixture.resources.admissionStore.readStoredMessage(message.id.msgId);
        expect(stored?.policy.fallbackCarrier).toBe(fallbackCarrier);
    });
});

function createDurableRoomMulticast(resourceId: string): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'chat', resourceId, contextId: 'room' },
            groupRef: ORIGIN_ROOM,
            typeId: 'chat.message.v1',
            resource: { text: resourceId },
            options: {
                ack: 'all-logical-recipients',
                reliability: 'at-least-once',
                ttlMs: 30_000,
                qos: { durability: { algo: 'local-outbox' } }
            }
        }
    );
}
