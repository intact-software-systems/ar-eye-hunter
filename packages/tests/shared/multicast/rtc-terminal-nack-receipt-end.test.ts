import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { GroupMember } from '@shared/api/group-types.ts';

import { createDefaultOutboundTestRuntime, enqueueOutboundOrThrow } from '../alm/outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../alm/outbound-test-payload.ts';
import {
    createFrozenGrantedMulticast,
    PUBLICATION_TOPIC_ID,
    PUBLISH_AND_SUBSCRIBE,
    signPublication,
    SUBSCRIBE_ONLY
} from './rtc-publication-proof-fixtures.ts';
import { createChainHop, createRelayChain, toControlTuples } from './rtc-relay-chain-test-support.ts';
import type { RtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';
import { createRtcTopicSubscriptionsFixture } from './rtc-topic-subscription-reader-fixtures.ts';

interface DirectRecipientsFixture {
    readonly origin: ALOutboundMessageRuntime<OutboundTestPayload>;
    /** Holds the room as the origin does: `a` an active member. */
    readonly b: RtcRelayOverlayFixture;
    /** Holds a roster from which `a` was removed, so it fences `a`'s room sends. */
    readonly c: RtcRelayOverlayFixture;
    readonly toB: ALMessage;
    readonly toC: ALMessage;
    readonly settlements: ALDeliverySettlement[];
    readonly sendCount: () => number;
    /** The peers each ACK-timeout retry was planned for. */
    readonly retriedFor: (readonly string[])[];
}

const ACTIVE_TOKEN = createRtcTopicSubscriptionsFixture([PUBLICATION_TOPIC_ID]);
const ACK_TIMEOUT_MS = 2_000;

describe('an RTC origin\'s receiver receipt over two direct recipients, one of which fences the sender', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('counts the other recipient\'s ACK after one recipient fences the sender, and ends the receipt hop-refused at the next ACK timeout', async () => {
        const fixture = await createDirectRecipientsFixture();
        await fixture.b.receive(fixture.toB, 'a');
        await fixture.c.receive(fixture.toC, 'a');
        expect(toControlTuples(await fixture.b.readSentControls('a'))).toEqual([['ack', 'b', 'delivered']]);
        expect(toControlTuples(await fixture.c.readSentControls('a'))).toEqual([['nack', 'c', 'membership-fenced']]);

        await deliverAll([...await fixture.c.readSent('a'), ...await fixture.b.readSent('a')], fixture.origin);
        expect(readReceiptFacts(fixture).map((fact) => fact.kind)).toEqual(['acknowledgement']);

        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 2);

        expect([fixture.b.delivered.length, fixture.c.delivered.length]).toEqual([1, 0]);
        expect(fixture.sendCount()).toBe(1);
        const common = { msgId: fixture.toB.id.msgId, traceId: 'trace-feed-1', carrier: 'rtc', atMs: expect.any(Number), lane: 'durable' };
        expect(readReceiptFacts(fixture)).toEqual([
            {
                ...common,
                kind: 'acknowledgement',
                mode: 'receiver',
                confirmedHopPeerIds: ['b'],
                unconfirmedHopPeerIds: ['c'],
                expectedRecipientPeerIds: ['b', 'c'],
                confirmedRecipientPeerIds: ['b'],
                unconfirmedRecipientPeerIds: ['c'],
                outsideAudienceRecipientPeerIds: [],
                complete: false
            },
            {
                ...common,
                kind: 'receipt-exhausted',
                mode: 'receiver',
                confirmedPeerIds: ['b'],
                unconfirmedPeerIds: ['c'],
                outsideAudiencePeerIds: [],
                cause: 'hop-refused',
                hopPeerId: 'c',
                nackReason: 'membership-fenced',
                detail: 'Hop c refused the message: membership-fenced.'
            }
        ]);
    });

    it('retries the silent recipient at the ACK timeout when no recipient refused', async () => {
        const fixture = await createDirectRecipientsFixture();
        await fixture.b.receive(fixture.toB, 'a');
        await deliverAll(await fixture.b.readSent('a'), fixture.origin);

        await vi.advanceTimersByTimeAsync(5 * ACK_TIMEOUT_MS);

        expect(fixture.sendCount()).toBe(4);
        expect(fixture.retriedFor).toEqual([['c'], ['c'], ['c']]);
    });

    it('retries the silent recipient and not the one that fenced the sender at the ACK timeout', async () => {
        const fixture = await createDirectRecipientsFixture();
        await fixture.c.receive(fixture.toC, 'a');
        await deliverAll(await fixture.c.readSent('a'), fixture.origin);

        await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + 2);

        expect(fixture.retriedFor).toEqual([['b']]);
        expect(fixture.sendCount()).toBe(2);
        expect(readReceiptFacts(fixture)).toEqual([]);
    });
});

/** `a` signs one receiver room send frozen to `b` and `c`, each a direct next hop; its outbound owner tracks the receipt. */
async function createDirectRecipientsFixture(): Promise<DirectRecipientsFixture> {
    const chain = await createRelayChain(['a', 'b', 'c'], { a: PUBLISH_AND_SUBSCRIBE, b: SUBSCRIBE_ONLY, c: SUBSCRIBE_ONLY });
    const fenced = { ...chain.snapshot, members: chain.snapshot.members.map((member) => member.principalId === 'a' ? toRemovedMember(member) : member) };
    const b = createChainHop(chain, { selfPeerId: 'b', neighbourPeerIds: ['a'], topicSubscriptions: ACTIVE_TOKEN });
    const c = createChainHop({ ...chain, snapshot: fenced }, { selfPeerId: 'c', neighbourPeerIds: ['a'], topicSubscriptions: ACTIVE_TOKEN });
    const frozen = createFrozenGrantedMulticast({ senderId: 'a', resourceId: 'feed-1', recipientPeerIds: ['b', 'c'], snapshotVersion: 3, ack: 'receiver' });
    const toB = await signPublication(chain.keys.a!, { ...frozen, forwarding: { ...frozen.forwarding, nextHopPeerIds: ['b'] } });
    const toC: ALMessage = { ...toB, forwarding: { ...toB.forwarding!, nextHopPeerIds: ['c'] } };
    const settlements: ALDeliverySettlement[] = [];
    const retriedFor: (readonly string[])[] = [];
    let sends = 0;
    const origin = createDefaultOutboundTestRuntime({
        carrier: 'rtc',
        settlements: (settlement) => settlements.push(settlement),
        sendPreparedMessage: async () => {
            sends += 1;
            return { status: 'sent' as const, submissionAttempted: true };
        },
        planOutgoingMessage: (msg) => ({
            msg,
            dropReasonCode: undefined,
            lane: 'volatile',
            preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }],
            ackTracking: {
                enabled: true,
                timeoutMs: ACK_TIMEOUT_MS,
                maxAttempts: 3,
                mode: 'receiver',
                expectedPeerIds: ['b', 'c'],
                nextHopPeerIds: ['b', 'c']
            }
        }),
        planRepairMessage: async (msg, request) => {
            retriedFor.push(request.failedPeerIds);
            return { msg, dropReasonCode: undefined, lane: 'volatile', preparedMessages: [{ kind: 'send', msgId: msg.id.msgId }] };
        }
    });
    await enqueueOutboundOrThrow(origin, toB);
    return { origin, b, c, toB, toC, settlements, sendCount: () => sends, retriedFor };
}

async function deliverAll(controls: readonly ALMessage[], origin: ALOutboundMessageRuntime<OutboundTestPayload>): Promise<void> {
    for (const control of controls) {
        expect(await origin.acceptControlMessage(control, 'peer')).toEqual({ kind: 'committed' });
    }
}

function readReceiptFacts(fixture: DirectRecipientsFixture): readonly ALDeliverySettlement[] {
    return fixture.settlements.filter((settlement) => settlement.kind === 'acknowledgement' || settlement.kind === 'receipt-exhausted');
}

function toRemovedMember(member: GroupMember): GroupMember {
    return { ...member, status: 'removed', joined: member.joined, left: null, removed: member.updated, banned: null };
}
