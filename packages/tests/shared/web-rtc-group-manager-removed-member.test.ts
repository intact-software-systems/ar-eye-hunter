import { describe, expect, it } from 'vitest';

import type { OverlayInfo } from '@shared/api/api-config.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';
import {
    acceptActiveLayoutGroup,
    createGroupSnapshot,
    createRtcConnectionHarness,
    createTestGroupPeerLedger,
    type RtcConnectionHarness
} from './web-rtc-group-manager-test-fixture.ts';

const MEMBERS = ['self', 'peer-a', 'peer-b'];

describe('WebRtcGroupManager when a member departs', () => {
    it.each(['removed', 'banned'] as const)(
        'closes the connection to a %s member at once, although the room layout still names it',
        async (status) => {
            const room = await createConnectedRooms('room');

            await room.manager.acceptGroupUpdate(toDeparture('room', 2, status));

            expect(room.connection.knownPeerIds()).toEqual(['peer-b']);
        }
    );

    it('closes a connection already in its grace once its member is banned', async () => {
        const room = await createConnectedRooms('room');
        await room.adopt(toDeparture('room', 2, 'dropped'));
        expect(room.connection.knownPeerIds()).toEqual(['peer-a', 'peer-b']);

        await room.manager.acceptGroupUpdate(toDeparture('room', 3, 'banned'));

        expect(room.connection.knownPeerIds()).toEqual(['peer-b']);
    });

    it.each(['dropped', 'left'] as const)(
        'keeps the connection of a member that %s for the grace',
        async (departure) => {
            const room = await createConnectedRooms('room');

            await room.adopt(toDeparture('room', 2, departure));

            expect(room.connection.knownPeerIds()).toEqual(['peer-a', 'peer-b']);
        }
    );

    it('keeps the connection of a removed member while another room wants the peer', async () => {
        const rooms = await createConnectedRooms('room', 'other-room');

        await rooms.manager.acceptGroupUpdate(toDeparture('room', 2, 'removed'));

        expect(rooms.connection.knownPeerIds()).toEqual(['peer-a', 'peer-b']);
        expect(rooms.manager.isRevokedPeer(createMemberRoom('room', 1).group, 'peer-a')).toBe(true);
        expect(rooms.manager.isRevokedPeer(createMemberRoom('other-room', 1).group, 'peer-a')).toBe(false);
    });

    it.each(['invited', 'left'] as const)(
        'still counts a member as removed once its row reads %s',
        async (status) => {
            const rooms = await createConnectedRooms('room', 'other-room');
            await rooms.manager.acceptGroupUpdate(toDeparture('room', 2, 'removed'));

            await rooms.manager.acceptGroupUpdate(toDeparture('room', 3, status));

            expect(rooms.manager.isRevokedPeer(createMemberRoom('room', 1).group, 'peer-a')).toBe(true);
        }
    );

    it('keeps the grace of a member that leaves the last shared room after an earlier removal from another', async () => {
        const rooms = await createConnectedRooms('room', 'other-room');
        await rooms.adopt(toDeparture('room', 2, 'removed'));

        await rooms.adopt(toDeparture('other-room', 2, 'left'));

        expect(rooms.connection.knownPeerIds()).toEqual(['peer-a', 'peer-b']);
    });

    it('closes the connection to a member removed while this page was out of the room', async () => {
        const room = await createConnectedRooms('room');
        await room.manager.delete(createMemberRoom('room', 1).group, { retainConnections: true });
        expect(room.connection.knownPeerIds()).toEqual(['peer-a', 'peer-b']);

        await room.adopt(toDeparture('room', 2, 'removed'));

        expect(room.connection.knownPeerIds()).toEqual(['peer-b']);
    });

    it('keeps the connection of a member another application\'s room of the same id removed', async () => {
        const rooms = await createConnectedRooms('room');
        const elsewhere = createGroupSnapshot({
            groupId: 'room',
            applicationId: 'app-2',
            membershipVersion: 1,
            memberSessionIds: MEMBERS
        });
        await rooms.adopt(elsewhere);

        await rooms.manager.acceptGroupUpdate(withDeparture({ ...elsewhere, causalRevision: { groupRevision: 2, presenceRevision: 2 } }, 'removed'));

        expect(rooms.connection.knownPeerIds()).toEqual(['peer-a', 'peer-b']);
        expect(rooms.manager.isRevokedPeer(createMemberRoom('room', 1).group, 'peer-a')).toBe(false);
    });

    it('keeps the grace of a removed member present in another room whose layout does not name it', async () => {
        const rooms = await createConnectedRooms('room');
        await rooms.manager.acceptGroupUpdate(createMemberRoom('other-room', 1));

        await rooms.adopt(toDeparture('room', 2, 'removed'));

        expect(rooms.connection.knownPeerIds()).toEqual(['peer-a', 'peer-b']);
    });

    it('closes the connection to a removed member whose other room it is not present in', async () => {
        const rooms = await createConnectedRooms('room', 'other-room');
        await rooms.adopt(toDeparture('other-room', 2, 'dropped'));

        await rooms.adopt(toDeparture('room', 2, 'removed'));

        expect(rooms.connection.knownPeerIds()).toEqual(['peer-b']);
    });

    it('keeps a connection on this page\'s return to a room that removed the member before', async () => {
        const rooms = await createConnectedRooms('room', 'other-room');
        await rooms.adopt(toDeparture('room', 2, 'removed'));
        await rooms.manager.delete(createMemberRoom('room', 1).group, { retainConnections: true });
        await rooms.manager.delete(createMemberRoom('other-room', 1).group, { retainConnections: true });

        await rooms.adopt(toDeparture('room', 3, 'removed'));

        expect(rooms.connection.knownPeerIds()).toEqual(['peer-a', 'peer-b']);
    });

    it('forgets who was removed once the room itself is gone', async () => {
        const rooms = await createConnectedRooms('room', 'other-room');
        await rooms.adopt(toDeparture('room', 2, 'removed'));

        await rooms.manager.delete(createMemberRoom('room', 1).group);

        expect(rooms.manager.isRevokedPeer(createMemberRoom('room', 1).group, 'peer-a')).toBe(false);
    });

    it('does not count a member that left on its own as removed', async () => {
        const rooms = await createConnectedRooms('room', 'other-room');

        await rooms.adopt(toDeparture('room', 2, 'left'));

        expect(rooms.manager.isRevokedPeer(createMemberRoom('room', 1).group, 'peer-a')).toBe(false);
    });

    it('dials a removed member again once the room admits it again', async () => {
        const room = await createConnectedRooms('room');
        await room.manager.acceptGroupUpdate(toDeparture('room', 2, 'removed'));

        await room.adopt(createMemberRoom('room', 3));

        expect(room.connection.knownPeerIds()).toEqual(['peer-b', 'peer-a']);
        expect(room.manager.isRevokedPeer(createMemberRoom('room', 3).group, 'peer-a')).toBe(false);
    });
});

type Departure = 'dropped' | 'invited' | 'left' | 'removed' | 'banned';

interface ConnectedRooms {
    readonly connection: RtcConnectionHarness;
    readonly manager: WebRtcGroupManager;
    /** Accepts the room together with the layout of its present members. */
    adopt(room: GroupSnapshot): Promise<void>;
}

/** A page in the named rooms, connected to `peer-a` and `peer-b`, which every room's layout names. */
async function createConnectedRooms(...groupIds: readonly string[]): Promise<ConnectedRooms> {
    const connection = createRtcConnectionHarness('self');
    const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
    const manager = new WebRtcGroupManager(
        connection.service,
        createTestGroupPeerLedger('self', {
            groupCache: new LatestRepository<string, GroupSnapshot>(),
            acceptedOverlayCache
        }),
        {
            onReconcilePassEnded: () => {},
            onOverlayAdopted: () => Promise.resolve(),
            timers: createDefaultTimers()
        }
    );
    const adopt = async (room: GroupSnapshot) => await acceptActiveLayoutGroup(manager, acceptedOverlayCache, room);
    for (const groupId of groupIds) {
        await adopt(createMemberRoom(groupId, 1));
    }
    connection.nativePeer('peer-a').setConnected();
    connection.nativePeer('peer-b').setConnected();
    return { connection, manager, adopt };
}

function createMemberRoom(groupId: string, membershipVersion: number): GroupSnapshot {
    return createGroupSnapshot({ groupId, membershipVersion, memberSessionIds: MEMBERS });
}

/** The room as its snapshot reads once `peer-a` is no longer present; a dropped member stays an active one. */
function toDeparture(
    groupId: string,
    membershipVersion: number,
    departure: Departure
): GroupSnapshot {
    return withDeparture(createMemberRoom(groupId, membershipVersion), departure);
}

function withDeparture(room: GroupSnapshot, departure: Departure): GroupSnapshot {
    return {
        ...room,
        members: room.members.map((member) => member.principalId === 'peer-a' ? toDeparted(member, departure) : member),
        activeSessions: room.activeSessions.filter((session) => session.sessionId !== 'peer-a')
    };
}

function toDeparted(member: GroupMember, departure: Departure): GroupMember {
    const { joined, updated } = member;
    switch (departure) {
        case 'dropped':
            return member;
        case 'invited':
            return {
                ...member,
                status: 'invited',
                joined: null,
                invitedByPrincipalId: 'self',
                left: null,
                removed: null,
                banned: null
            };
        case 'left':
            return { ...member, status: 'left', joined, left: updated, removed: null, banned: null };
        case 'removed':
            return { ...member, status: 'removed', joined, left: null, removed: updated, banned: null };
        case 'banned':
            return { ...member, status: 'banned', joined, left: null, removed: null, banned: updated };
    }
}
