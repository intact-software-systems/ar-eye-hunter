import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { GroupPresencePublicationKey, GroupSnapshot } from '@shared/api/group-types.ts';
import {
    computeRtcPublicationAdmission,
    type RtcPublicationAdmissionInput,
    type RtcPublicationAdmitted,
    type RtcPublicationRefusalCode
} from '@shared/multicast/publication/compute-rtc-publication-admission.ts';
import { Either } from '@shared/resilience/Either.ts';

import { ORIGIN_ROOM } from '../rtc-origin-overlay-fixture.ts';
import {
    createFrozenGrantedMulticast,
    createPublicationRoomSnapshot,
    PUBLISH_AND_SUBSCRIBE,
    PUBLISH_ONLY,
    SUBSCRIBE_ONLY,
    type PublicationRoomInput
} from '../rtc-publication-proof-fixtures.ts';

const NOW_EPOCH_MS = Date.parse('2026-01-01T00:00:00Z');

const KEYS: Readonly<Record<string, GroupPresencePublicationKey>> = {
    a: toKey('key-a'),
    b: toKey('key-b'),
    r: toKey('key-r')
};

const ROOM: PublicationRoomInput = {
    sessionIds: ['a', 'b', 'r'],
    snapshotVersion: 3,
    keys: KEYS,
    grants: { a: PUBLISH_AND_SUBSCRIBE, b: PUBLISH_AND_SUBSCRIBE }
};

/** A frame whose topic the page does not grant and that is no room send, a room unicast: it needs no proof. */
const NEEDS_NO_PROOF = { topicGranted: false, proofRequired: false } as const;

/** An ordinary room send, on a topic the page does not grant: it needs a proof and no grant, whatever its receipt. */
const ORDINARY_ROOM_SEND = { topicGranted: false, proofRequired: true } as const;

/** A frame its origin froze as a granted publication: its signed mark says the topic is granted. */
const MARKED = createSignedLookingMulticast({ granted: true });

const UNMARKED = { message: createSignedLookingMulticast() } as const;

/** A receiver that declared no granted channel and whose snapshot lists no grant row for the topic. */
const UNGRANTED = { topicGranted: false } as const;

const UNGRANTED_ROOM = createPublicationRoomSnapshot({ ...ROOM, grants: {} });

const BEHIND = createPublicationRoomSnapshot({ ...ROOM, snapshotVersion: 2 });

const BEHIND_UNGRANTED = createPublicationRoomSnapshot({ ...ROOM, snapshotVersion: 2, grants: {} });

const REVOKED = createPublicationRoomSnapshot({ ...ROOM, grants: { b: PUBLISH_AND_SUBSCRIBE } });

describe('computeRtcPublicationAdmission', () => {
    it('delivers an admitted room send whose sender left since, and refuses one on a granted topic', () => {
        const senderLeft = {
            snapshot: createPublicationRoomSnapshot({ ...ROOM, sessionIds: ['b', 'r'] }),
            signatureValid: false,
            senderLeftSinceAdmission: true
        };

        expect(computeRtcPublicationAdmission({ ...toAdmissionInput(), ...ORDINARY_ROOM_SEND, ...senderLeft }))
            .toEqual(Either.ofRight({ delivery: 'deliver' }));
        expect(computeRtcPublicationAdmission({ ...toAdmissionInput(), ...senderLeft }))
            .toEqual(Either.ofLeft({ code: 'no-publish-grant' }));
    });

    it.each<[string, Partial<RtcPublicationAdmissionInput>, RtcPublicationRefusalCode]>([
        ['no readable snapshot', { snapshot: null }, 'no-authority'],
        ['an expired group', { snapshot: toGroup(createPublicationRoomSnapshot(ROOM), { expiresAtEpochMs: NOW_EPOCH_MS }) }, 'no-authority'],
        ['an inactive group', { snapshot: toGroup(createPublicationRoomSnapshot(ROOM), { status: 'archived' }) }, 'no-authority'],
        ['no proof', { message: createSignedLookingMulticast({ proof: undefined }) }, 'missing-proof'],
        ['a broadcast', { message: createSignedLookingMulticast({ targets: { mode: 'broadcast', scope: 'room', groupRef: ORIGIN_ROOM } }) }, 'unbound-target'],
        ['a multicast frozen at no snapshot version', {
            message: createSignedLookingMulticast({ targets: { mode: 'multicast', groupRef: ORIGIN_ROOM } })
        }, 'unbound-target'],
        ['a forged senderId naming a member whose key differs', {
            message: createSignedLookingMulticast({ senderId: 'b', keyId: 'key-a' })
        }, 'unknown-key'],
        ['a sender whose presence row registered no key', {
            snapshot: createPublicationRoomSnapshot({ ...ROOM, keys: { b: KEYS.b!, r: KEYS.r! } })
        }, 'unknown-key'],
        ['a target frozen at a snapshot newer than this one', {
            message: createSignedLookingMulticast({ snapshotVersion: 4 })
        }, 'authority-ahead'],
        ['a proof the verifier did not verify', { signatureValid: false }, 'invalid-signature'],
        ['a revoked publisher', {
            snapshot: createPublicationRoomSnapshot({ ...ROOM, grants: { a: SUBSCRIBE_ONLY, b: PUBLISH_AND_SUBSCRIBE } })
        }, 'no-publish-grant'],
        ['a publisher demoted to spectator', { snapshot: toSpectator(createPublicationRoomSnapshot(ROOM), 'a') }, 'no-publish-grant']
    ])('refuses %s as %s', (_name, override, code) => {
        const admission = computeRtcPublicationAdmission({ ...toAdmissionInput(), ...override });

        expect(admission.left).toEqual({ code });
    });

    it.each<[string, ALMessage['targets']]>([
        ['a unicast', { mode: 'unicast', toPeerId: 'b' }],
        ['a world broadcast', { mode: 'broadcast', scope: 'world' }]
    ])('refuses %s naming no room as unbound before it reads a snapshot or a proof', (_name, targets) => {
        const admission = computeRtcPublicationAdmission({
            ...toAdmissionInput(),
            snapshot: null,
            message: { ...createSignedLookingMulticast({ proof: undefined }), targets }
        });

        expect(admission.left).toEqual({ code: 'unbound-target' });
    });

    it.each<[string, Partial<RtcPublicationAdmissionInput>]>([
        ['no readable snapshot', { snapshot: null }],
        ['a snapshot older than the frame', { snapshot: createPublicationRoomSnapshot({ ...ROOM, snapshotVersion: 2 }) }],
        ['a snapshot newer than the frame', { snapshot: createPublicationRoomSnapshot({ ...ROOM, snapshotVersion: 4 }) }]
    ])('refuses a proof on a room unicast, which needs none, whatever the receiver holds: %s', (_name, override) => {
        const admission = computeRtcPublicationAdmission({
            ...toAdmissionInput(),
            ...NEEDS_NO_PROOF,
            message: { ...createSignedLookingMulticast(), targets: { mode: 'unicast', toPeerId: 'b', groupRef: ORIGIN_ROOM } },
            ...override
        });

        expect(admission.left).toEqual({ code: 'proof-not-required' });
    });

    it('refuses a proof on a frame that needs none and names no room before anything else: no snapshot can grant it', () => {
        const admission = computeRtcPublicationAdmission({
            ...toAdmissionInput(),
            ...NEEDS_NO_PROOF,
            snapshot: null,
            message: { ...createSignedLookingMulticast(), targets: { mode: 'broadcast', scope: 'world' } }
        });

        expect(admission.left).toEqual({ code: 'proof-not-required' });
    });

    it('fails closed on a null snapshot before it reads anything else of the frame', () => {
        const admission = computeRtcPublicationAdmission({
            ...toAdmissionInput(),
            snapshot: null,
            message: createSignedLookingMulticast({ proof: undefined }),
            signatureValid: false
        });

        expect(admission.left?.code).toBe('no-authority');
    });

    it.each<[string, Partial<RtcPublicationAdmissionInput>, RtcPublicationAdmitted['delivery']]>([
        ['a frozen subscribe holder whose token is active', {}, 'deliver'],
        ['a frozen subscribe holder whose token is still pending', { ownSubscriptionActive: false }, 'forward-not-subscribed'],
        ['a frozen recipient whose own snapshot revoked its subscribe after the freeze', {
            snapshot: createPublicationRoomSnapshot({ ...ROOM, grants: { a: PUBLISH_AND_SUBSCRIBE, b: PUBLISH_ONLY } })
        }, 'forward-not-subscribed'],
        ['a session outside the frozen audience without a token', { frozenRecipient: false, ownSubscriptionActive: false }, 'forward-only'],
        ['a session outside the frozen audience holding subscribe and an active token', { frozenRecipient: false }, 'deliver']
    ])('answers %s with %s', (_name, override, delivery) => {
        expect(computeRtcPublicationAdmission({ ...toAdmissionInput(), ...override }).right).toEqual({ delivery });
    });

    it.each<[string, PublicationRoomInput['grants']]>([
        ['an unsubscribed relay', { a: PUBLISH_AND_SUBSCRIBE, b: PUBLISH_AND_SUBSCRIBE }],
        ['a publisher-only relay', { a: PUBLISH_AND_SUBSCRIBE, r: PUBLISH_ONLY }]
    ])('only forwards at %s outside the frozen audience, whatever its own token', (_name, grants) => {
        const admission = computeRtcPublicationAdmission({
            ...toAdmissionInput(),
            snapshot: createPublicationRoomSnapshot({ ...ROOM, grants }),
            selfPrincipalId: 'r',
            frozenRecipient: false
        });

        expect(admission.right).toEqual({ delivery: 'forward-only' });
    });

    it('decides by a snapshot newer than the frame: its grants, not the ones the origin froze at', () => {
        const message = createSignedLookingMulticast({ snapshotVersion: 3 });
        const newer = { ...ROOM, snapshotVersion: 5 };

        const revoked = computeRtcPublicationAdmission({
            ...toAdmissionInput(),
            message,
            snapshot: createPublicationRoomSnapshot({ ...newer, grants: { b: PUBLISH_AND_SUBSCRIBE } })
        });
        const subscribed = computeRtcPublicationAdmission({
            ...toAdmissionInput(),
            message,
            snapshot: createPublicationRoomSnapshot({ ...newer, grants: { a: PUBLISH_ONLY, r: SUBSCRIBE_ONLY } }),
            selfPrincipalId: 'r'
        });

        expect([revoked.left?.code, subscribed.right]).toEqual(['no-publish-grant', { delivery: 'deliver' }]);
    });

    it.each<[string, Partial<RtcPublicationAdmissionInput>, RtcPublicationRefusalCode]>([
        ['no proof', { message: createSignedLookingMulticast({ proof: undefined }) }, 'missing-proof'],
        ['a forged senderId naming a member whose key differs', {
            message: createSignedLookingMulticast({ senderId: 'b', keyId: 'key-a' })
        }, 'unknown-key'],
        ['a proof the verifier did not verify', { signatureValid: false }, 'invalid-signature'],
        ['no readable snapshot', { snapshot: null }, 'no-authority']
    ])('refuses an ordinary room send with %s as %s, as it refuses a granted frame', (_name, override, code) => {
        const admission = computeRtcPublicationAdmission({ ...toAdmissionInput(), ...ORDINARY_ROOM_SEND, ...override });

        expect(admission.left).toEqual({ code });
    });

    it('delivers a verified ordinary room send by its room plan alone: it reads no grant and no token', () => {
        const admission = computeRtcPublicationAdmission({
            ...toAdmissionInput(),
            ...ORDINARY_ROOM_SEND,
            snapshot: createPublicationRoomSnapshot({ ...ROOM, grants: {} }),
            ownSubscriptionActive: false,
            frozenRecipient: false
        });

        expect(admission.right).toEqual({ delivery: 'deliver' });
    });

    it('judges an ordinary room send by its sender\'s key alone: a receiver whose snapshot is behind the freeze delivers it', () => {
        const behind = createPublicationRoomSnapshot({ ...ROOM, snapshotVersion: 2 });

        const ordinary = computeRtcPublicationAdmission({ ...toAdmissionInput(), ...ORDINARY_ROOM_SEND, snapshot: behind });
        const granted = computeRtcPublicationAdmission({ ...toAdmissionInput(), snapshot: behind });

        expect([ordinary.right, granted.left]).toEqual([{ delivery: 'deliver' }, { code: 'authority-ahead' }]);
    });

    it('refuses an ordinary room send whose sender\'s key a snapshot behind the freeze does not name as unknown-key', () => {
        const admission = computeRtcPublicationAdmission({
            ...toAdmissionInput(),
            ...ORDINARY_ROOM_SEND,
            snapshot: createPublicationRoomSnapshot({ ...ROOM, snapshotVersion: 2, keys: { b: KEYS.b!, r: KEYS.r! } })
        });

        expect(admission.left).toEqual({ code: 'unknown-key' });
    });

    it.each<[string, Partial<RtcPublicationAdmissionInput>, Either<{ code: RtcPublicationRefusalCode; }, RtcPublicationAdmitted>]>([
        ['marked, on a topic the receiver grants, behind the freeze', { snapshot: BEHIND }, Either.ofLeft({ code: 'authority-ahead' })],
        ['marked, on a topic the receiver grants, as new as the freeze', {}, Either.ofRight({ delivery: 'deliver' })],
        [
            'marked, on a topic the receiver does not grant, behind the freeze',
            { ...UNGRANTED, snapshot: BEHIND_UNGRANTED },
            Either.ofLeft({
                code: 'authority-ahead'
            })
        ],
        [
            'marked, on a topic the receiver does not grant, as new as the freeze',
            { ...UNGRANTED, snapshot: UNGRANTED_ROOM },
            Either.ofLeft({
                code: 'no-publish-grant'
            })
        ],
        ['unmarked, on a topic the receiver grants, behind the freeze', { ...UNMARKED, snapshot: BEHIND }, Either.ofLeft({ code: 'authority-ahead' })],
        [
            'unmarked, on a topic the receiver grants, whose snapshot revoked its publisher',
            { ...UNMARKED, snapshot: REVOKED },
            Either.ofLeft({
                code: 'no-publish-grant'
            })
        ],
        [
            'unmarked, on a topic the receiver does not grant, behind the freeze',
            { ...UNMARKED, ...UNGRANTED, snapshot: BEHIND_UNGRANTED },
            Either.ofRight({
                delivery: 'deliver'
            })
        ],
        [
            'unmarked, on a topic the receiver does not grant, as new as the freeze',
            { ...UNMARKED, ...UNGRANTED, snapshot: UNGRANTED_ROOM },
            Either.ofRight({
                delivery: 'deliver'
            })
        ]
    ])('judges a frame %s: granted by its mark or the receiver\'s grant, else by its key alone (Q5)', (_name, override, expected) => {
        const admission = computeRtcPublicationAdmission({ ...toAdmissionInput(), message: MARKED, ...override });

        expect([admission.left, admission.right]).toEqual([expected.left, expected.right]);
    });

    it('carries no payload resource in any refusal it returns', () => {
        const message = createSignedLookingMulticast({ text: 'secret-resource-text' });
        const refusals = [
            { snapshot: null },
            { signatureValid: false },
            { snapshot: createPublicationRoomSnapshot({ ...ROOM, grants: {} }) }
        ].map((override) => computeRtcPublicationAdmission({ ...toAdmissionInput(), message, ...override }).left);

        expect(refusals.every((refusal) => refusal !== undefined)).toBe(true);
        expect(JSON.stringify(refusals)).not.toContain('secret-resource-text');
    });
});

interface SignedLookingMulticastInput {
    readonly senderId?: string;
    readonly keyId?: string;
    readonly snapshotVersion?: number;
    readonly text?: string;
    readonly proof?: undefined;
    readonly targets?: ALMessage['targets'];
    readonly granted?: true;
}

/** A frozen room multicast carrying a proof: the admission reads only its keyId, the verifier judges its bytes. */
function createSignedLookingMulticast(input: SignedLookingMulticastInput = {}): ALMessage {
    const senderId = input.senderId ?? 'a';
    const message = createFrozenGrantedMulticast({
        senderId,
        resourceId: 'feed-1',
        recipientPeerIds: ['a', 'b', 'r'],
        snapshotVersion: input.snapshotVersion ?? 3,
        text: input.text,
        granted: input.granted
    });
    const proof = { alg: 'ES256' as const, keyId: input.keyId ?? `key-${senderId}`, signature: 'signature' };
    return {
        ...message,
        targets: 'targets' in input ? input.targets : message.targets,
        proof: 'proof' in input ? undefined : proof
    };
}

function toAdmissionInput(): RtcPublicationAdmissionInput {
    return {
        message: createSignedLookingMulticast(),
        topicGranted: true,
        proofRequired: true,
        snapshot: createPublicationRoomSnapshot(ROOM),
        selfPrincipalId: 'b',
        signatureValid: true,
        ownSubscriptionActive: true,
        frozenRecipient: true,
        senderLeftSinceAdmission: false,
        nowEpochMs: NOW_EPOCH_MS
    };
}

function toGroup(snapshot: GroupSnapshot, group: Partial<GroupSnapshot['group']>): GroupSnapshot {
    return { ...snapshot, group: { ...snapshot.group, ...group } as GroupSnapshot['group'] };
}

function toSpectator(snapshot: GroupSnapshot, principalId: string): GroupSnapshot {
    return {
        ...snapshot,
        members: snapshot.members.map((member) => member.principalId === principalId ? { ...member, role: 'spectator' as const } : member)
    };
}

function toKey(keyId: string): GroupPresencePublicationKey {
    return { keyId, publicJwk: { kty: 'EC', crv: 'P-256', x: `${keyId}-x`, y: `${keyId}-y` } };
}
