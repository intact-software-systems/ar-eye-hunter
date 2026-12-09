import { describe, expect, it } from 'vitest';

import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALPrincipalBroadcastMessage,
    newALUnicastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import {
    toALPublicationLaneKey,
    toALPublicationStreamKey,
    toALSendStreamKey
} from '@shared/al-contracts/publication/to-al-publication-stream-key.ts';
import { fnv1a64 } from '@shared/queuebox/AppQueueIdentity.ts';

import { WIDEST_FIXED_LIST } from './widest-fixed-list.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const OTHER_ROOM = { ...ROOM, groupId: 'other-room' };
const PRINCIPAL = { applicationId: 'app', workspaceId: 'workspace', principalId: 'principal-1' };
/** `live-stream-` and a 64-bit digest in base 36, which is at most 13 characters. */
const MAX_STREAM_KEY_CHARACTERS = 25;

function route(resourceId = 'entity-1') {
    return { topicId: 'live', resourceId, contextId: 'room' };
}

function roomMulticast(overrides: { groupRef?: typeof ROOM; resourceId?: string; senderId?: string; } = {}) {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: overrides.senderId ?? 'sender',
            route: route(overrides.resourceId),
            groupRef: overrides.groupRef ?? ROOM,
            typeId: 'pose.v1',
            resource: { x: 1 }
        }
    );
}

function fixedList(peerIds: readonly string[]): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'sender',
        route: route(),
        scope: 'room',
        typeId: 'pose.v1',
        resource: { x: 1 },
        options: {
            groupRef: ROOM,
            recipientPeerIds: peerIds
        }
    });
}

describe('toALPublicationStreamKey (D467)', () => {
    it('is stable for the same message and independent of the payload and msgId', () => {
        expect(toALPublicationStreamKey(roomMulticast())).toBe(toALPublicationStreamKey(roomMulticast()));
        expect(toALPublicationStreamKey(roomMulticast()))
            .toBe(toALPublicationStreamKey(newALMulticastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: route(),
                groupRef: ROOM,
                typeId: 'pose.v1',
                resource: { x: 2 }
            })));
    });

    it('is live-stream- and the 64-bit digest of the JSON of the fourteen-field tuple, absent fields as null, pinned to one key', () => {
        const tuple = JSON.stringify([
            'sender',
            'multicast',
            'app',
            'workspace',
            'room',
            null,
            null,
            null,
            null,
            null,
            'live',
            'room',
            'pose.v1',
            'entity-1'
        ]);

        expect(toALPublicationStreamKey(roomMulticast())).toBe(`live-stream-${fnv1a64(tuple)}`);
        expect(toALPublicationStreamKey(roomMulticast())).toBe('live-stream-es2vw4pzm06q');
    });

    it(`is at most ${MAX_STREAM_KEY_CHARACTERS} characters for a broadcast and for a fixed list of 256 sessions`, () => {
        const roomBroadcast = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: route(),
            scope: 'room',
            typeId: 'pose.v1',
            resource: { x: 1 },
            options: { groupRef: ROOM }
        });
        const keys = [roomBroadcast, fixedList(WIDEST_FIXED_LIST), roomMulticast()].map(toALPublicationStreamKey);

        for (const key of keys) {
            expect(key.length).toBeLessThanOrEqual(MAX_STREAM_KEY_CHARACTERS);
        }
    });

    it('differs for two groupIds', () => {
        expect(toALPublicationStreamKey(roomMulticast({ groupRef: OTHER_ROOM })))
            .not.toBe(toALPublicationStreamKey(roomMulticast()));
    });

    it('differs for two resourceIds', () => {
        expect(toALPublicationStreamKey(roomMulticast({ resourceId: 'entity-2' })))
            .not.toBe(toALPublicationStreamKey(roomMulticast()));
    });

    it('differs for two senders', () => {
        expect(toALPublicationStreamKey(roomMulticast({ senderId: 'other' })))
            .not.toBe(toALPublicationStreamKey(roomMulticast()));
    });

    it('differs for a room multicast and a fixed list of the same room', () => {
        expect(toALPublicationStreamKey(fixedList(['peer-a', 'peer-b'])))
            .not.toBe(toALPublicationStreamKey(roomMulticast()));
    });

    it('differs for two fixed lists and is equal for the same list in another order', () => {
        const key = toALPublicationStreamKey(fixedList(['peer-a', 'peer-b']));

        expect(toALPublicationStreamKey(fixedList(['peer-b', 'peer-a']))).toBe(key);
        expect(toALPublicationStreamKey(fixedList(['peer-a', 'peer-c']))).not.toBe(key);
    });

    it('differs for two room broadcasts differing only in exceptPeerIds and ignores their order', () => {
        const toKey = (exceptPeerIds: readonly string[] | undefined) =>
            toALPublicationStreamKey(
                newALBroadcastMessage({
                    createdAtEpochMs: Date.now(),
                    senderId: 'sender',
                    route: route(),
                    scope: 'room',
                    typeId: 'pose.v1',
                    resource: { x: 1 },
                    options: { groupRef: ROOM, exceptPeerIds }
                })
            );

        expect(toKey(['peer-a'])).not.toBe(toKey(['peer-b']));
        expect(toKey(['peer-a'])).not.toBe(toKey(undefined));
        expect(toKey(['peer-a', 'peer-b'])).toBe(toKey(['peer-b', 'peer-a']));
    });

    it('ignores the fences minSnapshotVersion and rosterVersion', () => {
        const toKey = (minSnapshotVersion: number) =>
            toALPublicationStreamKey(
                newALBroadcastMessage({
                    createdAtEpochMs: Date.now(),
                    senderId: 'sender',
                    route: route(),
                    scope: 'room',
                    typeId: 'pose.v1',
                    resource: { x: 1 },
                    options: {
                        groupRef: ROOM,
                        minSnapshotVersion,
                        rosterVersion: minSnapshotVersion
                    }
                })
            );

        expect(toKey(1)).toBe(toKey(2));
    });

    it('does not reorder the message it reads', () => {
        const message = fixedList(['peer-b', 'peer-a']);

        toALPublicationStreamKey(message);

        expect(message.targets).toMatchObject({ recipientPeerIds: ['peer-b', 'peer-a'] });
    });

    it('differs for a room unicast and a room multicast of the same resource', () => {
        const unicast = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: route(),
            toPeerId: 'peer-a',
            typeId: 'pose.v1',
            resource: { x: 1 },
            options: { groupRef: ROOM }
        });

        expect(toALPublicationStreamKey(unicast)).not.toBe(toALPublicationStreamKey(roomMulticast()));
    });

    it('keys a multicast by the sender fixed list the stage sees, before the carrier freezes the audience', () => {
        const fixed: ALMessage = {
            ...roomMulticast(),
            targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds: ['peer-a'] }
        };

        expect(toALPublicationStreamKey(fixed)).not.toBe(toALPublicationStreamKey(roomMulticast()));
    });

    it('differs for a principal broadcast, a room broadcast and a room multicast of one room', () => {
        const principal = newALPrincipalBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: route(),
                target: { groupRef: ROOM, principalRef: PRINCIPAL },
                typeId: 'pose.v1',
                resource: { x: 1 }
            }
        );
        const roomBroadcast = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: route(),
            scope: 'room',
            typeId: 'pose.v1',
            resource: { x: 1 },
            options: {
                groupRef: ROOM
            }
        });
        const keys = [principal, roomBroadcast, roomMulticast()].map(toALPublicationStreamKey);

        expect(new Set(keys).size).toBe(3);
    });

    it('differs for two principals', () => {
        const toKey = (principalId: string) =>
            toALPublicationStreamKey(newALPrincipalBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'sender',
                    route: route(),
                    target: { groupRef: ROOM, principalRef: { ...PRINCIPAL, principalId } },
                    typeId: 'pose.v1',
                    resource: { x: 1 }
                }
            ));

        expect(toKey('principal-2')).not.toBe(toKey('principal-1'));
    });

    it('differs for a world broadcast, an all broadcast and a unicast with equal resourceId', () => {
        const world = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: route(),
            scope: 'world',
            typeId: 'pose.v1',
            resource: { x: 1 }
        });
        const everyone = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: route(),
            scope: 'all',
            typeId: 'pose.v1',
            resource: { x: 1 }
        });
        const unicast = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: route(),
            toPeerId: 'peer-a',
            typeId: 'pose.v1',
            resource: { x: 1 }
        });
        const otherUnicast = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: route(),
            toPeerId: 'peer-b',
            typeId: 'pose.v1',
            resource: { x: 1 }
        });
        const keys = [world, everyone, unicast, otherUnicast].map(toALPublicationStreamKey);

        expect(new Set(keys).size).toBe(4);
    });

    it('never collides when a field carries a delimiter look-alike', () => {
        const left = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: route('b/c'),
            toPeerId: 'peer',
            typeId: 'pose.v1',
            resource: {}
        });
        const right = newALUnicastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: route('b'),
            toPeerId: 'peer',
            typeId: 'c/pose.v1',
            resource: {}
        });

        expect(toALPublicationStreamKey(left)).not.toBe(toALPublicationStreamKey(right));
    });

    it('keeps an absent field distinct from the string null', () => {
        const absent = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: route(),
            scope: 'world',
            typeId: 'pose.v1',
            resource: {}
        });
        const literal = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: route('null'),
            scope: 'world',
            typeId: 'pose.v1',
            resource: {}
        });

        expect(toALPublicationStreamKey(absent)).not.toBe(toALPublicationStreamKey(literal));
    });
});

describe('toALPublicationLaneKey (D467)', () => {
    it('is the channel: topicId/typeId', () => {
        expect(toALPublicationLaneKey(roomMulticast())).toBe('live/pose.v1');
    });

    it('is shared by every stream of the channel', () => {
        expect(toALPublicationLaneKey(roomMulticast({ resourceId: 'entity-2' })))
            .toBe(toALPublicationLaneKey(roomMulticast({ groupRef: OTHER_ROOM })));
    });
});

describe('toALSendStreamKey', () => {
    it('is the 64-bit digest of the JSON of the topic and the message type, pinned to one key', () => {
        expect(toALSendStreamKey(roomMulticast())).toBe(fnv1a64(JSON.stringify(['live', 'pose.v1'])));
    });

    it('is one key for every sender, room and resource of a channel', () => {
        expect(toALSendStreamKey(roomMulticast({ resourceId: 'entity-2', senderId: 'other' })))
            .toBe(toALSendStreamKey(roomMulticast({ groupRef: OTHER_ROOM })));
    });

    it('differs for two message types on one topic, and never collides on a delimiter look-alike', () => {
        const typed = (topicId: string, typeId: string): ALMessage => {
            const message = roomMulticast();
            return { ...message, route: { ...message.route, topicId }, payload: { ...message.payload, typeId } };
        };

        expect(toALSendStreamKey(typed('match', 'match.heartbeat.v1'))).not.toBe(toALSendStreamKey(typed('match', 'match.live.v1')));
        expect(toALSendStreamKey(typed('a/b', 'c'))).not.toBe(toALSendStreamKey(typed('a', 'b/c')));
    });

    it('is at most 13 characters however long the message type', () => {
        const message = roomMulticast();

        expect(toALSendStreamKey({ ...message, payload: { ...message.payload, typeId: 't'.repeat(10_000) } }).length)
            .toBeLessThanOrEqual(13);
    });
});
