import { describe, expect, it } from 'vitest';

import { newALMulticastMessage } from '@shared/al-contracts/al-contract.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import type { ALInboundMessageOwner } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundResolvedDeliverySnapshot } from '@shared/alm/inbound/al-inbound-ordering-validation.ts';
import type { ALSessionConversation } from '@shared/alm/inbound/session-conversation/al-session-conversation.ts';
import {
    computeALSessionDeliveryLeaseMutations,
    type ALSessionDeliveryLease,
    type ALSessionDeliveryLeaseStored
} from '@shared/alm/inbound/session-conversation/compute-al-session-delivery-lease.ts';
import {
    computeALOrderingRecordEndMs,
    isALOrderingRecordLive
} from '@shared/alm/inbound/session-conversation/is-al-ordering-record-live.ts';
import { resolveALSessionClaimLease } from '@shared/alm/inbound/session-conversation/start-al-session-delivery-lease.ts';

import { INBOUND_TEST_SOURCE } from '../../inbound-runtime-test-fixture.ts';
import { session } from '../session-copies.ts';

const T = 1_800_000_000_000;
const TRACK_KEY = 'chat:sender:0';
/** Copy 2 lives 2 s; the claim that hands it to the app, made 500 ms in, holds it until 10 s. */
const LEASE: ALSessionDeliveryLease = { trackKey: TRACK_KEY, seq: 2, effectId: 'delivery-2', untilMs: T + 10_000 };

const MSG = newALMulticastMessage({
    createdAtEpochMs: T,
    senderId: 'sender',
    route: { topicId: 'chat', contextId: 'room', resourceId: 'copy-2' },
    groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
    typeId: 'chat.v1',
    resource: {},
    options: { orderingKey: 'chat', seq: 2, ttlMs: 2_000 }
});

const SLOT: ALInboundResolvedDeliverySnapshot = {
    trackKey: TRACK_KEY,
    seq: 2,
    msg: MSG,
    plan: planALMessageHandling(MSG, { nowMs: T, selfPeerId: 'self', fromPeerId: 'sender' }),
    carrier: 'ws',
    copyCarriers: [{ carrier: 'ws', ackToPeerId: null }],
    completesThrough: 2,
    delivery: { effectId: 'delivery-2', untilMs: T + 2_000 },
    ownerRetainUntilMs: T + 2_000
};

const RECORD: ALSessionConversation = {
    orderingKey: 'chat',
    senderId: 'sender',
    epoch: 0,
    lastContiguousSeq: 2,
    bufferedSeqs: [],
    updatedAtMs: T,
    gaps: [],
    arrived: [{ seq: 2, expiresAtMs: T + 2_000, deliverableUntilMs: T + 2_000, message: { senderId: 'sender', msgId: MSG.id.msgId } }],
    notices: []
};

const OWNER: ALInboundMessageOwner = {
    msgId: MSG.id.msgId,
    senderId: 'sender',
    source: INBOUND_TEST_SOURCE,
    supersedenceKey: null,
    deliveredLocally: true
};

/** The rows a durable page read, each of which ends before the lease: the owner row and the track 1 s after 500 ms. */
const STORED: ALSessionDeliveryLeaseStored = {
    slot: SLOT,
    progress: { completedThrough: 1, expireAtTimestamp: T + 2_000 },
    record: RECORD,
    owner: OWNER,
    ownerExpiryBasis: {
        durability: 'durable',
        nowMs: T + 500,
        retention: normalizeALRuntimeStoreRetention({ msgOwnerTtlMs: 1_000 })
    },
    orderingTrackTtlMs: 1_000
};

describe('computeALSessionDeliveryLeaseMutations', () => {
    it('keeps the slot, the envelope, the owner row, the progress and the record\'s statement as long as the lease', () => {
        expect(computeALSessionDeliveryLeaseMutations(LEASE, STORED)).toEqual({
            kind: 'kept',
            mutations: [
                {
                    kind: 'set-ordering',
                    trackKey: TRACK_KEY,
                    snapshot: { ...RECORD, arrived: [{ ...RECORD.arrived[0]!, deliverableUntilMs: T + 10_000 }] }
                },
                {
                    kind: 'set-buffered',
                    snapshot: {
                        trackKey: TRACK_KEY,
                        seq: 2,
                        msg: MSG,
                        plan: SLOT.plan,
                        carrier: 'ws',
                        copyCarriers: SLOT.copyCarriers,
                        completesThrough: 2,
                        delivery: { effectId: 'delivery-2', untilMs: T + 10_000 }
                    },
                    expireAtTimestamp: T + 10_000
                },
                {
                    kind: 'set-inbound-message',
                    value: { msgId: MSG.id.msgId, senderId: 'sender', msg: MSG, retainUntilMs: T + 10_000 },
                    expireAtTimestamp: T + 10_000
                },
                { kind: 'set-msg-owner', value: OWNER, expireAtTimestamp: T + 10_000 },
                {
                    kind: 'set-delivery-progress',
                    trackKey: TRACK_KEY,
                    value: { completedThrough: 1, expireAtTimestamp: T + 10_000 }
                }
            ]
        });
    });

    // A volatile store's owner row already outlasts any lease of a claim made in it.
    it('writes no owner row on a volatile store', () => {
        const write = computeALSessionDeliveryLeaseMutations(LEASE, { ...STORED, owner: undefined });

        expect(write.kind === 'kept' && write.mutations.map((mutation) => mutation.kind)).toEqual([
            'set-ordering',
            'set-buffered',
            'set-inbound-message',
            'set-delivery-progress'
        ]);
    });

    it.each([
        { slot: 'gone', stored: { ...STORED, slot: undefined } },
        { slot: 'owned by no row', stored: { ...STORED, slot: { ...SLOT, delivery: undefined } } },
        {
            slot: 'owned by another row',
            stored: { ...STORED, slot: { ...SLOT, delivery: { effectId: 'release-2', untilMs: T + 2_000 } } }
        }
    ])('answers gone for a slot $slot, so the copy is not handed to the app', ({ stored }) => {
        expect(computeALSessionDeliveryLeaseMutations(LEASE, stored)).toEqual({ kind: 'gone' });
    });

    it.each([
        { what: 'a slot that lasts the lease already', stored: { ...STORED, slot: { ...SLOT, delivery: { effectId: 'delivery-2', untilMs: T + 10_000 } } } },
        { what: 'no progress', stored: { ...STORED, progress: undefined } },
        { what: 'a record that is not a session\'s', stored: { ...STORED, record: { lastContiguousSeq: 2, bufferedSeqs: [], updatedAtMs: T } } }
    ])('writes nothing and hands the copy on, for $what', ({ stored }) => {
        expect(computeALSessionDeliveryLeaseMutations(LEASE, stored)).toEqual({ kind: 'kept', mutations: [] });
    });
});

describe('resolveALSessionClaimLease', () => {
    const msg = session({ orderingKey: 'chat', seq: 2, priorSeq: 1 });
    const claim = { effectId: 'delivery-2', leaseUntilMs: T + 10_000, rowExpiresAtMs: T + 2_000 };

    it('keeps a session\'s copy whose claim ends after the row it claims', () => {
        expect(resolveALSessionClaimLease({ orderingObserver: 'addressed', msg, claim })).toEqual({
            trackKey: expect.any(String),
            seq: 2,
            effectId: 'delivery-2',
            untilMs: T + 10_000
        });
    });

    it.each([
        { what: 'at the WS server', input: { orderingObserver: 'every-track' as const, msg, claim } },
        { what: 'for a copy on no track', input: { orderingObserver: 'addressed' as const, msg: { ...msg, ordering: undefined }, claim } },
        { what: 'for a claim with no lease', input: { orderingObserver: 'addressed' as const, msg, claim: { ...claim, leaseUntilMs: undefined } } },
        { what: 'where the row ends with the lease', input: { orderingObserver: 'addressed' as const, msg, claim: { ...claim, rowExpiresAtMs: T + 10_000 } } }
    ])('keeps nothing $what', ({ input }) => {
        expect(resolveALSessionClaimLease(input)).toBeUndefined();
    });
});

describe('the end of a stored ordering record', () => {
    const snapshot = { lastContiguousSeq: 2, bufferedSeqs: [], updatedAtMs: T };

    it('ends the WS server\'s snapshot one TTL after its last write', () => {
        expect(computeALOrderingRecordEndMs(snapshot, 1_000)).toBe(T + 1_000);
    });

    it('ends a session\'s record no sooner than the last copy it names can still be delivered', () => {
        const record = { ...RECORD, arrived: [{ ...RECORD.arrived[0]!, deliverableUntilMs: T + 10_000 }] };
        const nameless: ALSessionConversation = { ...record, arrived: [] };

        expect(computeALOrderingRecordEndMs(record, 1_000)).toBe(T + 10_000);
        expect(computeALOrderingRecordEndMs(nameless, 1_000)).toBe(T + 1_000);
        expect(isALOrderingRecordLive(record, 1_000, T + 9_999)).toBe(true);
        expect(isALOrderingRecordLive(record, 1_000, T + 10_000)).toBe(false);
        expect(isALOrderingRecordLive(undefined, 1_000, T)).toBe(false);
    });
});
