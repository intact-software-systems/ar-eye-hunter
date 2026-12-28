import { describe, expect, it } from 'vitest';

import {
    newALMulticastMessage,
    newALUntargetedMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import type { OverlayInfo } from '@shared/api/api-config.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';
import {
    computeRtcOutboundCarrierAvailability,
    toRtcCarrierGapFrozenMessage
} from '@shared/multicast/compute-rtc-outbound-carrier-availability.ts';
import type { RtcFreezingOrigin } from '@shared/multicast/web-rtc-overlay-frozen-audience.ts';

import {
    createOriginOverlay,
    createOriginSnapshot,
    ORIGIN_ROOM,
    toOriginSnapshotAfterLeave
} from './rtc-origin-overlay-fixture.ts';

const NOW_MS = Date.parse('2026-01-01T00:00:00Z');
const SENDER_DEPARTED = { kind: 'unauthorized', cause: 'sender-departed', reason: 'Room sender has left the room' };

describe('computeRtcOutboundCarrierAvailability', () => {
    it('makes the exact accepted server overlay of a flowing room available', () => {
        const availability = computeFor({
            room: createRoom(),
            overlay: createOriginOverlay(['b'])
        });

        expect(availability).toMatchObject({
            kind: 'available',
            admission: { kind: 'authorized', memberPeerIds: ['a', 'b', 'c'] },
            context: { overlayId: 'room', overlay: { overlayVersion: 1 } }
        });
    });

    it.each(
        [
            [
                'no room snapshot',
                undefined,
                createOriginOverlay(['b']),
                'RTC room authority is not observed yet'
            ],
            [
                'a halted room',
                halted(createRoom()),
                createOriginOverlay(['b']),
                'RTC room transport is halted'
            ],
            [
                'no accepted layout',
                withIdentity(createRoom(), null),
                createOriginOverlay(['b']),
                'RTC room has no accepted layout'
            ],
            [
                'a removed accepted layout',
                withIdentity(createRoom(), {
                    groupRevision: 1,
                    presenceRevision: 1,
                    version: 1,
                    state: 'removed'
                }),
                createOriginOverlay(['b']),
                'RTC room has no accepted layout'
            ],
            [
                'no cached overlay',
                createRoom(),
                undefined,
                'RTC room has no cached overlay that is its exact accepted layout'
            ],
            [
                'a bootstrap overlay',
                createRoom(),
                { ...createOriginOverlay(['b']), provenance: 'bootstrap' },
                'RTC room has no cached overlay that is its exact accepted layout'
            ],
            [
                'an overlay of another layout version',
                createRoom(),
                { ...createOriginOverlay(['b']), overlayVersion: 2 },
                'RTC room has no cached overlay that is its exact accepted layout'
            ]
        ] as const
    )('reads %s as a carrier gap', (_gap, room, overlay, reason) => {
        expect(computeFor({ room, overlay })).toMatchObject({ kind: 'unavailable', reason });
    });

    it.each(
        [
            ['a removed overlay', createRoom(), {
                ...createOriginOverlay(['b']),
                state: 'removed'
            }],
            ['an overlay of another scope', createRoom(), {
                ...createOriginOverlay(['b']),
                groupRef: { ...ORIGIN_ROOM, workspaceId: 'other' }
            }],
            ['an expired room', {
                ...createRoom(),
                group: { ...createRoom().group, expiresAtEpochMs: NOW_MS }
            }, createOriginOverlay(['b'])]
        ] as const
    )('refuses %s as unauthorized', (_refusal, room, overlay) => {
        expect(computeFor({ room, overlay: overlay as OverlayInfo })).toMatchObject({
            kind: 'unauthorized',
            cause: 'authority-rejected'
        });
    });

    it('keeps a missing sender session on the exact overlay a pending room authority', () => {
        const room = createRoom();
        const withoutSender = {
            ...room,
            activeSessions: room.activeSessions.filter((session) => session.sessionId !== 'a')
        };

        expect(computeFor({ room: withoutSender, overlay: createOriginOverlay(['b']) }))
            .toMatchObject({ kind: 'pending' });
    });

    it.each([
        ['on its exact overlay', createOriginOverlay(['b'])],
        ['in a carrier gap', undefined]
    ])('refuses the own send of an origin whose room holds its own member left, %s', (_case, overlay) => {
        expect(computeFor({ room: toOriginSnapshotAfterLeave(createRoom(), 'a'), overlay })).toEqual(SENDER_DEPARTED);
    });

    it.each(['left', 'removed', 'banned'] as const)(
        'refuses the own send of an origin whose own member in the room reads %s',
        (status) => {
            expect(computeFor({ room: withOwnDeparture(status), overlay: createOriginOverlay(['b']) }))
                .toEqual(SENDER_DEPARTED);
        }
    );

    it('leaves the own send to the room authority when the departed member row belongs to another room', () => {
        const room = withOwnDeparture('left', 'other-room');

        expect(computeFor({ room, overlay: createOriginOverlay(['b']) })).toMatchObject({ kind: 'pending' });
    });

    it('leaves another sender\'s copy to the room authority when the origin\'s own member left', () => {
        const message = { ...createRoomMulticast(), id: { ...createRoomMulticast().id, senderId: 'b' } };

        expect(computeFor({ room: toOriginSnapshotAfterLeave(createRoom(), 'a'), overlay: createOriginOverlay(['b']), message }))
            .toMatchObject({ kind: 'pending' });
    });

    it('passes a message without a room through as available without an overlay context', () => {
        const message = newALUntargetedMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'a',
                route: { topicId: 'chat', resourceId: 'bare', contextId: 'room' },
                typeId: 'chat.message.v1',
                resource: {}
            }
        );

        expect(computeFor({ room: undefined, overlay: undefined, message })).toEqual({
            kind: 'available',
            admission: { kind: 'not-room' },
            context: undefined
        });
    });
});

/** The origin `a` freezing a send that is not a granted publication. */
const ORIGIN: RtcFreezingOrigin = { selfPeerId: 'a', subscribeHolders: null };

describe('toRtcCarrierGapFrozenMessage', () => {
    it('freezes a held origin multicast to the sessions its room authority admits, without the origin', () => {
        const message = createRoomMulticast();
        const availability = computeFor({ room: createRoom(), overlay: undefined, message });

        expect(toRtcCarrierGapFrozenMessage(message, availability, ORIGIN)?.targets).toEqual({
            mode: 'multicast',
            groupRef: ORIGIN_ROOM,
            recipientPeerIds: ['b', 'c'],
            snapshotVersion: 4
        });
    });

    it('freezes a held granted publication to the subscribe holders its origin names, marked granted (Q5)', () => {
        const message = createRoomMulticast();
        const availability = computeFor({ room: createRoom(), overlay: undefined, message });

        expect(toRtcCarrierGapFrozenMessage(message, availability, { selfPeerId: 'a', subscribeHolders: new Set(['c']) })?.targets)
            .toEqual({ mode: 'multicast', groupRef: ORIGIN_ROOM, recipientPeerIds: ['c'], snapshotVersion: 4, granted: true });
    });

    it('leaves the audience to the overlay plan when the carrier is available or the room is unobserved', () => {
        const message = createRoomMulticast();

        expect(
            toRtcCarrierGapFrozenMessage(
                message,
                computeFor({ room: createRoom(), overlay: createOriginOverlay(['b']), message }),
                ORIGIN
            )
        )
            .toBeUndefined();
        expect(
            toRtcCarrierGapFrozenMessage(
                message,
                computeFor({ room: undefined, overlay: undefined, message }),
                ORIGIN
            )
        )
            .toBeUndefined();
    });
});

interface ComputeForInput {
    readonly room: GroupSnapshot | undefined;
    readonly overlay: OverlayInfo | undefined;
    readonly message?: ALMessage;
}

function computeFor(input: ComputeForInput) {
    return computeRtcOutboundCarrierAvailability({
        message: input.message ?? createRoomMulticast(),
        observation: {
            overlayId: input.overlay === undefined ? undefined : 'room',
            room: input.room,
            overlay: input.overlay,
            layoutChanges: { transitions: [], replacedLayoutOverlapMs: 15_000, planned: null },
            connectedPeerIds: ['b', 'c'],
            nowMs: NOW_MS
        },
        selfPeerId: 'a',
        selfPrincipalId: 'a',
        carrierGap: 'hold',
        qosProvider: {}
    });
}

function createRoom(): GroupSnapshot {
    const snapshot = createOriginSnapshot(['a', 'b', 'c'], 4);
    return {
        ...snapshot,
        activeSessions: snapshot.activeSessions.map((session) => ({
            ...session,
            expiresAtEpochMs: NOW_MS + 600_000
        }))
    };
}

function halted(room: GroupSnapshot): GroupSnapshot {
    return { ...room, group: { ...room.group, transportState: 'halted' } };
}

function withIdentity(
    room: GroupSnapshot,
    identity: GroupSnapshot['group']['acceptedLayoutIdentity']
): GroupSnapshot {
    return { ...room, group: { ...room.group, acceptedLayoutIdentity: identity } };
}

function createRoomMulticast(): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'chat', resourceId: 'availability', contextId: 'room' },
            groupRef: ORIGIN_ROOM,
            typeId: 'chat.message.v1',
            resource: {},
            options: { reliability: 'at-least-once', ttlMs: 30_000 }
        }
    );
}

/** The room after `a` left, with `a`'s own member row departed as `status`, in the room or in `groupId`. */
function withOwnDeparture(status: 'left' | 'removed' | 'banned', groupId = ORIGIN_ROOM.groupId): GroupSnapshot {
    const room = toOriginSnapshotAfterLeave(createRoom(), 'a');
    return {
        ...room,
        members: room.members.map((member): GroupMember => {
            if (member.principalId !== 'a' || member.status !== 'left') {
                return member;
            }
            const stamp = member.left;
            const departed = { ...member, groupId };
            switch (status) {
                case 'left':
                    return departed;
                case 'removed':
                    return { ...departed, status, left: null, removed: stamp, banned: null };
                case 'banned':
                    return { ...departed, status, left: null, removed: null, banned: stamp };
            }
        })
    };
}
