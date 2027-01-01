import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/al-policy.ts';
import { RtcNarrowResends } from '@shared/multicast/narrow-resend/rtc-narrow-resends.ts';

const MINUTE_MS = 60_000;
const ROUND_TRIP_MS = 1_000;

describe('how long a sender waits for its recipients', () => {
    it('remembers the round trip of a room while it sends in another', () => {
        const sender = createSender();
        sender.send('first-room', ['b']);
        sender.confirmLast(ROUND_TRIP_MS);
        const measuredMs = sender.send('first-room', ['b']);
        expect(measuredMs).toBeGreaterThan(ROUND_TRIP_MS);

        expect(sender.send('second-room', ['x'])).toBe(500);
        expect(sender.send('first-room', ['b'])).toBe(measuredMs);
    });

    it('forgets a round trip ten minutes after the last answer', () => {
        const sender = createSender();
        sender.send('first-room', ['b']);
        sender.confirmLast(ROUND_TRIP_MS);

        sender.pass(9 * MINUTE_MS);
        expect(sender.send('first-room', ['b'])).toBeGreaterThan(ROUND_TRIP_MS);
        sender.pass(2 * MINUTE_MS);
        expect(sender.send('first-room', ['b'])).toBe(500);
    });
});

function createSender() {
    let nowMs = 1_000_000;
    let last: ALMessage | undefined;
    const resends = new RtcNarrowResends({
        selfPeerId: 'a',
        clock: { nowMs: () => nowMs },
        setting: { wait: { initialMs: 500, minMs: 500, maxMs: 8_000, endsAfterMs: 8_000 } }
    });
    return {
        pass: (ms: number) => {
            nowMs += ms;
        },
        /** How long the receipt of a new message waits. */
        send: (groupId: string, recipientPeerIds: readonly string[]): number => {
            const msg = last = createRoomMessage(groupId, recipientPeerIds, nowMs);
            const planned = resends.toTrackedPlan({
                plan: {
                    msg,
                    dropReasonCode: undefined,
                    lane: 'volatile',
                    preparedMessages: [],
                    ackTracking: { enabled: true, mode: 'receiver', nextHopPeerIds: [], expectedPeerIds: recipientPeerIds, timeoutMs: 2_000, maxAttempts: 3 }
                },
                effective: normalizeALQosPolicy(msg).effective,
                isAdmission: true
            });
            return planned.ackTracking!.timeoutMs;
        },
        confirmLast: (afterMs: number) => {
            nowMs += afterMs;
            resends.acceptSettlement({
                kind: 'acknowledgement',
                msgId: last!.id.msgId,
                traceId: last!.id.traceId,
                carrier: 'rtc',
                atMs: nowMs,
                mode: 'receiver',
                confirmedHopPeerIds: [],
                unconfirmedHopPeerIds: [],
                expectedRecipientPeerIds: ['b'],
                confirmedRecipientPeerIds: ['b'],
                unconfirmedRecipientPeerIds: [],
                refusedRecipientPeerIds: [],
                outsideAudienceRecipientPeerIds: [],
                complete: true
            });
        }
    };
}

function createRoomMessage(groupId: string, recipientPeerIds: readonly string[], createdAtEpochMs: number): ALMessage {
    return toALFrozenMulticastMessage(
        newALMulticastMessage({
            createdAtEpochMs,
            senderId: 'a',
            route: { topicId: 'chat', resourceId: 'feed', contextId: groupId },
            groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId },
            typeId: 'chat.message.v1',
            resource: {},
            options: { ack: 'receiver', reliability: 'at-least-once', ttlMs: 30_000 }
        }),
        { recipientPeerIds, snapshotVersion: 1 }
    );
}
