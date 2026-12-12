import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, newALRoute } from '@shared/al-contracts/al-contract.ts';
import { AL_RECEIPT_DEADLINE_GRACE_MS } from '@shared/al-contracts/al-control.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import type { ALStoreDurability } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { DEFAULT_AL_REPOSITORY_TTL_MS, normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import {
    ALOutboundAdmissionMutations,
    toALOutboundOrderingTrackMutations,
    toALOutboundSentPositionMutations
} from '@shared/alm/outbound/admission/al-outbound-admission-mutations.ts';
import type { ALOutboundSentPositions } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import {
    decodeALOutboundOrderingMessageKey,
    toALOutboundOrderingHeadKey,
    toALOutboundOrderingMessageKey,
    toALOutboundOrderingTrackPrefix,
    toALOutboundRoomSentFloorKey,
    toALOutboundSentPositionKey
} from '@shared/alm/outbound/admission/al-outbound-ordering-track-keys.ts';
import {
    decodeALOutboundSentPositionRecord,
    decodeALOutboundTrackPositionRow
} from '@shared/alm/outbound/admission/decode-al-outbound-track-position-row.ts';

const NAMESPACE = 'outbound';
const SESSION_HEADS = 'session-heads';
const RECORDING = 'recording-carrier';
const NOW_MS = 1_700_000_000_000;
const TRACK_KEY = 'room-1:session-a:1';

/** Seq 5 on the track: `b` was last sent 4, `c` nothing, `d` already 5 (a retry), `e` 7 (a later row committed first). */
const POSITIONS: ALOutboundSentPositions = {
    trackKey: TRACK_KEY,
    seq: 5,
    priorSeqByRecipient: { b: 4, c: 0, d: 5, e: 7 }
};

function createMutations(durability: ALStoreDurability): ALOutboundAdmissionMutations {
    return new ALOutboundAdmissionMutations({
        namespace: NAMESPACE,
        orderingHeadNamespace: NAMESPACE,
        supersedenceNamespace: NAMESPACE,
        recordingCarrierNamespace: undefined,
        canonicalScope: 'scope',
        retention: normalizeALRuntimeStoreRetention(),
        supersedenceTrackTtlMs: 60_000,
        durability
    });
}

describe('the sent-position row key', () => {
    it('names one recipient on one track, apart from the track head', () => {
        expect(toALOutboundSentPositionKey(NAMESPACE, TRACK_KEY, 'b')).toBe(`outbound:sent-position:["${TRACK_KEY}","b"]`);
        expect(toALOutboundSentPositionKey(NAMESPACE, TRACK_KEY, 'b')).not.toBe(toALOutboundOrderingHeadKey(NAMESPACE, TRACK_KEY));
    });

    it('names the track\'s room-wide floor apart from its head and its recipients\' positions', () => {
        expect(toALOutboundRoomSentFloorKey(NAMESPACE, TRACK_KEY)).toBe(`outbound:pending-report-floor:${TRACK_KEY}`);
        expect(toALOutboundRoomSentFloorKey(NAMESPACE, TRACK_KEY)).not.toBe(toALOutboundOrderingHeadKey(NAMESPACE, TRACK_KEY));
    });

    it('keeps a track and a recipient apart whatever characters they hold', () => {
        expect(toALOutboundSentPositionKey(NAMESPACE, 'track:b', 'c')).not.toBe(toALOutboundSentPositionKey(NAMESPACE, 'track', 'b:c'));
    });
});

describe('the ordering-message key family of one track', () => {
    it('names every sequence of one track and none of a track sharing its prefix', () => {
        const prefix = toALOutboundOrderingTrackPrefix(NAMESPACE, 'game-1:a:1');

        expect(toALOutboundOrderingMessageKey(NAMESPACE, 'game-1:a:1', 1).startsWith(prefix)).toBe(true);
        expect(toALOutboundOrderingMessageKey(NAMESPACE, 'game-1:a:1', 12).startsWith(prefix)).toBe(true);
        expect(toALOutboundOrderingMessageKey(NAMESPACE, 'game-10:a:1', 1).startsWith(prefix)).toBe(false);
        expect(toALOutboundOrderingMessageKey(NAMESPACE, 'game-1:a:10', 1).startsWith(prefix)).toBe(false);
    });

    it('keeps a track whose key holds a quote and a comma apart from its neighbour', () => {
        const prefix = toALOutboundOrderingTrackPrefix(NAMESPACE, 'game-"1",a:1');

        expect(toALOutboundOrderingMessageKey(NAMESPACE, 'game-"1",a:1', 3).startsWith(prefix)).toBe(true);
        expect(toALOutboundOrderingMessageKey(NAMESPACE, 'game-"1"', 3).startsWith(prefix)).toBe(false);
        expect(toALOutboundOrderingMessageKey(NAMESPACE, 'game-"1",a:10', 3).startsWith(prefix)).toBe(false);
    });

    it('decodes the track and the sequence a key names, and nothing from a key of another family', () => {
        const key = toALOutboundOrderingMessageKey(NAMESPACE, TRACK_KEY, 7);

        expect(decodeALOutboundOrderingMessageKey(NAMESPACE, key)).toEqual({ trackKey: TRACK_KEY, seq: 7 });
        expect(decodeALOutboundOrderingMessageKey('other', key)).toBeUndefined();
        expect(decodeALOutboundOrderingMessageKey(NAMESPACE, toALOutboundOrderingHeadKey(NAMESPACE, TRACK_KEY))).toBeUndefined();
        expect(decodeALOutboundOrderingMessageKey(NAMESPACE, `${NAMESPACE}:ordering-message:["track"]`)).toBeUndefined();
        expect(decodeALOutboundOrderingMessageKey(NAMESPACE, `${NAMESPACE}:ordering-message:["track","1"]`)).toBeUndefined();
        expect(decodeALOutboundOrderingMessageKey(NAMESPACE, `${NAMESPACE}:ordering-message:["track",1`)).toBeUndefined();
    });
});

describe('a stored track position, a head or a sent position', () => {
    it('decodes the sequence the track reached', () => {
        expect(decodeALOutboundTrackPositionRow({ seq: 3 })).toEqual({ seq: 3 });
    });

    it.each([
        { label: 'a sequence below 1', value: { seq: 0 } },
        { label: 'a fractional sequence', value: { seq: 1.5 } },
        { label: 'an unknown field', value: { seq: 3, recipientPeerId: 'b' } },
        { label: 'a missing sequence', value: {} },
        { label: 'a bare number', value: 3 }
    ])('refuses $label as corrupt', ({ value }) => {
        expect(() => decodeALOutboundTrackPositionRow(value)).toThrow(TypeError);
    });
});

describe('the positions a sent row or a send keeps', () => {
    it('decodes each recipient position, and reads an absent field as nothing recorded', () => {
        expect(decodeALOutboundSentPositionRecord({ b: 4, c: 0 })).toEqual({ b: 4, c: 0 });
        expect(decodeALOutboundSentPositionRecord(undefined)).toBeNull();
        expect(decodeALOutboundSentPositionRecord(null)).toBeNull();
    });

    it.each([
        { label: 'a negative position', value: { b: -1 } },
        { label: 'a fractional position', value: { b: 1.5 } },
        { label: 'an empty recipient', value: { '': 1 } },
        { label: 'a list', value: [1] },
        { label: 'a bare number', value: 3 }
    ])('refuses $label as corrupt', ({ value }) => {
        expect(() => decodeALOutboundSentPositionRecord(value)).toThrow(TypeError);
    });

    it('refuses a list and more recipients than one audience holds, each by its own statement', () => {
        const recipients = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`r${index}`, 1]));

        expect(Object.keys(decodeALOutboundSentPositionRecord(recipients(AL_MESSAGE_RESOURCE_LIMITS.collectionEntries))!))
            .toHaveLength(AL_MESSAGE_RESOURCE_LIMITS.collectionEntries);
        expect(() => decodeALOutboundSentPositionRecord(recipients(AL_MESSAGE_RESOURCE_LIMITS.collectionEntries + 1)))
            .toThrow('Stored outbound sent positions exceed the audience limit');
        expect(() => decodeALOutboundSentPositionRecord([1])).toThrow('Stored outbound sent positions must be a plain record');
    });
});

describe('the sent-position mutations of one admission', () => {
    it('writes nothing when the admission recorded no positions', () => {
        expect(toALOutboundSentPositionMutations(undefined, NOW_MS, 'pair')).toEqual([]);
    });

    it('moves each recipient whose prior is below the sequence to it, and never moves one back', () => {
        expect(toALOutboundSentPositionMutations(POSITIONS, NOW_MS + 1_000, 'pair')).toEqual([
            { kind: 'set-sent-position', namespace: 'pair', trackKey: TRACK_KEY, recipientPeerId: 'b', seq: 5, expireAtTimestamp: NOW_MS + 1_000 },
            { kind: 'set-sent-position', namespace: 'pair', trackKey: TRACK_KEY, recipientPeerId: 'c', seq: 5, expireAtTimestamp: NOW_MS + 1_000 }
        ]);
    });

    it('sets the row under its key with the sequence, beside the head it shares a retention with', () => {
        const mutations = createMutations('durable');
        const deadlineAtMs = NOW_MS + 1_000;

        const [position, head] = mutations.computeStateWrites([
            ...toALOutboundSentPositionMutations(POSITIONS, deadlineAtMs, 'pair').slice(0, 1),
            { kind: 'set-ordering-head', trackKey: TRACK_KEY, seq: 5, observedSeq: 4, expireAtTimestamp: deadlineAtMs }
        ], NOW_MS);

        expect(position).toEqual({
            key: toALOutboundSentPositionKey(NAMESPACE, TRACK_KEY, 'b'),
            value: { seq: 5 },
            expireAtTimestamp: NOW_MS + DEFAULT_AL_REPOSITORY_TTL_MS,
            guard: undefined
        });
        expect(position?.expireAtTimestamp).toBe(head?.expireAtTimestamp);
    });

    it('moves the room-wide sent position beside the head it moves with, over the floor it read, under the head\'s retention', () => {
        const mutations = new ALOutboundAdmissionMutations({
            namespace: NAMESPACE,
            orderingHeadNamespace: SESSION_HEADS,
            supersedenceNamespace: SESSION_HEADS,
            recordingCarrierNamespace: undefined,
            canonicalScope: 'scope',
            retention: normalizeALRuntimeStoreRetention(),
            supersedenceTrackTtlMs: 60_000,
            durability: 'durable'
        });
        const sent = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'session-a',
                route: newALRoute('room.chat', 'room-1', 'room-position'),
                groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' },
                typeId: 'chat.message.v1',
                resource: {},
                options: { ttlMs: 30_000, orderingKey: 'chat' }
            }
        );
        const msg = { ...sent, ordering: { ...sent.ordering, seq: 5 } };
        const trackKey = toALOrderingTrackKey(msg)!;
        const observed = { pendingReportSeqs: [{ seq: 4, expiresAtMs: NOW_MS + 1_000 }] };
        const value = { pendingReportSeqs: [{ seq: 4, expiresAtMs: NOW_MS + 1_000 }, { seq: 5, expiresAtMs: NOW_MS + 1_000 }] };
        const head = { trackKey, seq: 5, observedSeq: 4 };

        const writes = mutations.computeStateWrites(
            toALOutboundOrderingTrackMutations(
                { msg, orderingHead: head, roomSentFloor: { observed, value }, sentPositions: undefined },
                NOW_MS + 1_000
            ),
            NOW_MS
        );

        expect(writes.map((write) => ({ key: write.key, value: write.value, guard: write.guard }))).toEqual([
            { key: toALOutboundOrderingMessageKey(NAMESPACE, trackKey, 5), value: msg.id.msgId, guard: undefined },
            {
                key: toALOutboundOrderingHeadKey(SESSION_HEADS, trackKey),
                value: { seq: 5 },
                guard: { kind: 'ordering-head', expected: { seq: 4 } }
            },
            {
                key: toALOutboundRoomSentFloorKey(SESSION_HEADS, trackKey),
                value,
                guard: { kind: 'room-sent-floor', expected: observed }
            }
        ]);
        expect(writes[2]?.expireAtTimestamp).toBe(writes[1]?.expireAtTimestamp);
    });

    it('sets a reported recipient\'s position in the namespace the session\'s pairs share, and the floor under its guard', () => {
        const mutations = new ALOutboundAdmissionMutations({
            namespace: NAMESPACE,
            orderingHeadNamespace: SESSION_HEADS,
            supersedenceNamespace: SESSION_HEADS,
            recordingCarrierNamespace: undefined,
            canonicalScope: 'scope',
            retention: normalizeALRuntimeStoreRetention(),
            supersedenceTrackTtlMs: 60_000,
            durability: 'durable'
        });
        const observed = { pendingReportSeqs: [{ seq: 5, expiresAtMs: NOW_MS + 1_000 }, { seq: 6, expiresAtMs: NOW_MS + 1_000 }] };
        const value = { pendingReportSeqs: [{ seq: 6, expiresAtMs: NOW_MS + 1_000 }] };

        const writes = mutations.computeStateWrites([
            ...toALOutboundSentPositionMutations(POSITIONS, NOW_MS + 1_000, 'ordering-head').slice(0, 1),
            { kind: 'set-room-sent-floor', trackKey: TRACK_KEY, observed, value, expireAtTimestamp: NOW_MS + 1_000 }
        ], NOW_MS);

        expect(writes.map(({ key, value, guard }) => ({ key, value, guard }))).toEqual([
            { key: toALOutboundSentPositionKey(SESSION_HEADS, TRACK_KEY, 'b'), value: { seq: 5 }, guard: undefined },
            {
                key: toALOutboundRoomSentFloorKey(SESSION_HEADS, TRACK_KEY),
                value,
                guard: { kind: 'room-sent-floor', expected: observed }
            }
        ]);
    });

    it('sets back a recorded position in the recording carrier pair\'s namespace, over the value its report read', () => {
        const mutations = new ALOutboundAdmissionMutations({
            namespace: NAMESPACE,
            orderingHeadNamespace: SESSION_HEADS,
            supersedenceNamespace: SESSION_HEADS,
            recordingCarrierNamespace: RECORDING,
            canonicalScope: 'scope',
            retention: normalizeALRuntimeStoreRetention(),
            supersedenceTrackTtlMs: 60_000,
            durability: 'durable'
        });

        const [write] = mutations.computeStateWrites([
            {
                kind: 'unwind-recorded-sent-position',
                trackKey: TRACK_KEY,
                recipientPeerId: 'd',
                observedSeq: 5,
                seq: 3,
                expireAtTimestamp: NOW_MS + 1_000
            }
        ], NOW_MS);

        expect(write).toEqual({
            key: toALOutboundSentPositionKey(RECORDING, TRACK_KEY, 'd'),
            value: { seq: 3 },
            expireAtTimestamp: NOW_MS + DEFAULT_AL_REPOSITORY_TTL_MS,
            guard: { kind: 'recorded-sent-position', expected: { seq: 5 } }
        });
    });

    it('keeps a durable row to a deadline past the repository TTL', () => {
        const deadlineAtMs = NOW_MS + DEFAULT_AL_REPOSITORY_TTL_MS + 5_000;

        const [position] = createMutations('durable').computeStateWrites(
            toALOutboundSentPositionMutations(POSITIONS, deadlineAtMs, 'pair'),
            NOW_MS
        );

        expect(position?.expireAtTimestamp).toBe(deadlineAtMs);
    });

    it('keeps a memory pair row only to the deadline plus the receipt grace', () => {
        const deadlineAtMs = NOW_MS + 1_000;

        const [position] = createMutations('volatile').computeStateWrites(
            toALOutboundSentPositionMutations(POSITIONS, deadlineAtMs, 'pair'),
            NOW_MS
        );

        expect(position?.expireAtTimestamp).toBe(deadlineAtMs + AL_RECEIPT_DEADLINE_GRACE_MS);
    });
});
