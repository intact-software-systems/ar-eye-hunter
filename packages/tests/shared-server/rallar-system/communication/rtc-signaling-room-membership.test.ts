import { describe, expect, it } from 'vitest';

import { installRtcSignalingWsTopic } from '@shared-server/rallar-system/communication/install-rtc-signaling-ws-topic.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import type { GroupMember, GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { deliverToOpenSocket } from '@shared-test/shared-server/deliver-to-open-socket.ts';
import { withGroupStatus } from '../websocket/ws-topic-room-authorizer-fixture.ts';
import {
    connectRtcSignalingReceiver,
    createLiveWsNoticeBus,
    createRtcSignalingMessage,
    createRtcSignalingRoom,
    createRtcSignalingServer,
    installLiveWsNoticeBusSubscriber,
    RTC_SIGNALING_NOTICE_CHANNEL,
    RTC_SIGNALING_ROOM
} from './rtc-signaling-relay-fixture.ts';

type RoomRead = (room: GroupRef) => Promise<GroupSnapshot | undefined>;

/** One process holding the sender and the recipient, with a publication that would carry the signal further. */
async function relayWithRoom(readRoom: RoomRead, message = createRtcSignalingMessage('offer-1')) {
    const fixture = await createRtcSignalingServer('sender');
    const receiver = await connectRtcSignalingReceiver(fixture);
    const bus = createLiveWsNoticeBus();
    const timing: RallarTimingEvent[] = [];
    const reads: GroupRef[] = [];
    installRtcSignalingWsTopic({
        service: fixture.service,
        publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
        decideDelivery: deliverToOpenSocket,
        readRoom: async (room) => {
            reads.push(room);
            return await readRoom(room);
        },
        nowEpochMs: Date.now,
        timers: createDefaultTimers(),
        timing: (event) => timing.push(event)
    });
    const accepted = await fixture.service.acceptIncomingMessage(message, 'sender');
    if (accepted.right?.kind === 'admitted') {
        await expect.poll(() => timing.length, { timeout: 2_000 }).toBe(1);
    }
    return { accepted, receiver, bus, timing, reads, message };
}

function withMember(snapshot: GroupSnapshot, principalId: string, change: (member: GroupMember) => GroupMember): GroupSnapshot {
    return {
        ...snapshot,
        members: snapshot.members.map((member) => member.principalId === principalId ? change(member) : member)
    };
}

function departed(status: 'left' | 'removed' | 'banned'): (member: GroupMember) => GroupMember {
    return (member): GroupMember => {
        const base = { ...member, role: 'member' as const, left: null, removed: null, banned: null };
        switch (status) {
            case 'left':
                return { ...base, status, left: member.updated };
            case 'removed':
                return { ...base, status, removed: member.updated };
            case 'banned':
                return { ...base, status, banned: member.updated };
        }
    };
}

function withoutSession(snapshot: GroupSnapshot, sessionId: string): GroupSnapshot {
    return { ...snapshot, activeSessions: snapshot.activeSessions.filter((session) => session.sessionId !== sessionId) };
}

/** The states in which a session is no current member of the room, each as the room's snapshot records it. */
function notCurrent(sessionId: string): readonly (readonly [string, GroupSnapshot | undefined])[] {
    // The owner is the fixture's first session; the other one departs, so the room keeps an owner.
    const other = sessionId === 'sender' ? 'receiver' : 'sender';
    const room = createRtcSignalingRoom([other, sessionId]);
    return [
        ['was removed from the room', withMember(room, sessionId, departed('removed'))],
        ['was banned from the room', withMember(room, sessionId, departed('banned'))],
        ['left the room', withMember(room, sessionId, departed('left'))],
        ['is a member whose session is not in the room\'s presence', withoutSession(room, sessionId)],
        ['is a member whose session in the room\'s presence has expired', {
            ...room,
            activeSessions: room.activeSessions.map((session) => session.sessionId === sessionId ? { ...session, expiresAtEpochMs: Date.now() - 1 } : session)
        }],
        ['was never a member of the room', createRtcSignalingRoom([other])]
    ];
}

describe('the RTC signaling relay and the room a signal names', () => {
    it('relays a signal between two current members of the room it names, with one room read', async () => {
        const { receiver, bus, reads, message, timing } = await relayWithRoom(async () => createRtcSignalingRoom());

        expect(receiver.sent).toEqual([JSON.stringify(message)]);
        expect(bus.published).toEqual([]);
        expect(reads).toEqual([RTC_SIGNALING_ROOM]);
        expect(timing[0]).toMatchObject({ operation: 'local-send', status: 'ok' });
    });

    it.each(notCurrent('sender'))(
        'neither writes nor publishes a signal whose sender %s',
        async (_state, room) => {
            const { receiver, bus, reads, timing } = await relayWithRoom(async () => room);

            expect(timing[0]).toMatchObject({ operation: 'undelivered', status: 'ok' });
            expect(receiver.sent).toEqual([]);
            expect(bus.published).toEqual([]);
            expect(reads).toHaveLength(1);
        }
    );

    it.each(notCurrent('receiver'))(
        'neither writes nor publishes a signal whose recipient %s',
        async (_state, room) => {
            const { receiver, bus, reads, timing } = await relayWithRoom(async () => room);

            expect(timing[0]).toMatchObject({ operation: 'undelivered', status: 'ok' });
            expect(receiver.sent).toEqual([]);
            expect(bus.published).toEqual([]);
            expect(reads).toHaveLength(1);
        }
    );

    it('refuses a signal that names a room the store does not hold', async () => {
        const { receiver, bus, timing } = await relayWithRoom(async () => undefined);

        expect(timing[0]).toMatchObject({ operation: 'undelivered', status: 'ok' });
        expect(receiver.sent).toEqual([]);
        expect(bus.published).toEqual([]);
    });

    it('refuses a signal when the room read answers another room than the one it names', async () => {
        const other = { ...RTC_SIGNALING_ROOM, groupId: 'another-room' };
        const { receiver, bus, timing } = await relayWithRoom(async () => {
            const room = createRtcSignalingRoom();
            return { ...room, group: { ...room.group, groupId: other.groupId } };
        });

        expect(timing[0]).toMatchObject({ operation: 'undelivered', status: 'ok' });
        expect(receiver.sent).toEqual([]);
        expect(bus.published).toEqual([]);
    });

    it.each(['archived', 'deleted'] as const)('refuses a signal that names an %s room', async (status) => {
        const room = createRtcSignalingRoom();
        const { receiver, bus, timing } = await relayWithRoom(async () => ({ ...room, group: withGroupStatus(room.group, status) }));

        expect(timing[0]).toMatchObject({ operation: 'undelivered', status: 'ok' });
        expect(receiver.sent).toEqual([]);
        expect(bus.published).toEqual([]);
    });

    it('refuses a signal that names a room past its expiry', async () => {
        const room = createRtcSignalingRoom();
        const { receiver, bus, timing } = await relayWithRoom(async () => ({
            ...room,
            group: { ...room.group, expiresAtEpochMs: Date.now() - 1 }
        }));

        expect(timing[0]).toMatchObject({ operation: 'undelivered', status: 'ok' });
        expect(receiver.sent).toEqual([]);
        expect(bus.published).toEqual([]);
    });

    it('relays a guest\'s signal while the guest\'s access lasts, and refuses it once that access has ended', async () => {
        const now = Date.now();
        const asGuest = (expiresAtEpochMs: number) => (member: GroupMember): GroupMember => ({
            ...member,
            guestLease: { admittedAtEpochMs: now - 60_000, expiresAtEpochMs }
        });
        const room = createRtcSignalingRoom(['receiver', 'sender']);

        const admitted = await relayWithRoom(async () => withMember(room, 'sender', asGuest(now + 60_000)));
        const ended = await relayWithRoom(async () => withMember(room, 'sender', asGuest(now - 1)));

        expect(admitted.receiver.sent).toEqual([JSON.stringify(admitted.message)]);
        expect(ended.timing[0]).toMatchObject({ operation: 'undelivered', status: 'ok' });
        expect(ended.receiver.sent).toEqual([]);
        expect(ended.bus.published).toEqual([]);
    });

    it('neither writes nor publishes a signal while its room read fails, on each hand-over of the copy', async () => {
        const fixture = await createRtcSignalingServer('sender');
        const receiver = await connectRtcSignalingReceiver(fixture);
        const bus = createLiveWsNoticeBus();
        const timing: RallarTimingEvent[] = [];
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            decideDelivery: deliverToOpenSocket,
            readRoom: async () => {
                throw new Error('the room store is not reachable');
            },
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
            timing: (event) => timing.push(event)
        });

        await fixture.service.acceptIncomingMessage(createRtcSignalingMessage('offer-1'), 'sender');

        await expect.poll(() => timing.length, { timeout: 5_000 }).toBeGreaterThanOrEqual(2);
        expect(timing.map(({ operation, status }) => ({ operation, status })))
            .toEqual(timing.map(() => ({ operation: 'undelivered', status: 'error' })));
        expect(receiver.sent).toEqual([]);
        expect(bus.published).toEqual([]);
    });

    it('relays a spectator\'s signal: a spectator is a current member, though it sends no application data', async () => {
        const room = withMember(createRtcSignalingRoom(['receiver', 'sender']), 'sender', (member) => ({
            ...member,
            role: 'spectator'
        }));
        const { receiver, message } = await relayWithRoom(async () => room);

        expect(receiver.sent).toEqual([JSON.stringify(message)]);
    });

    it.each(['forming', 'planned', 'connecting', 'reconnecting'] as const)(
        'relays a signal in a room that is %s: signals are how its connections come up',
        async (lifecycleState) => {
            const room = createRtcSignalingRoom();
            const { receiver, message } = await relayWithRoom(async () => ({
                ...room,
                group: { ...room.group, lifecycleState }
            }));

            expect(receiver.sent).toEqual([JSON.stringify(message)]);
        }
    );

    it('refuses at ingress a signal that names a room of another workspace, and reads no room', async () => {
        const message = createRtcSignalingMessage('offer-1', {
            room: { ...RTC_SIGNALING_ROOM, workspaceId: 'another-workspace' }
        });
        const { accepted, receiver, reads } = await relayWithRoom(async () => createRtcSignalingRoom(), message);

        expect(accepted.left).toMatchObject({ code: 'unauthorized' });
        expect(receiver.sent).toEqual([]);
        expect(reads).toEqual([]);
    });

    it('refuses at ingress a signal that names a room of another application, and reads no room', async () => {
        const message = createRtcSignalingMessage('offer-1', {
            room: { ...RTC_SIGNALING_ROOM, applicationId: 'another-application' }
        });
        const { accepted, receiver, reads } = await relayWithRoom(async () => createRtcSignalingRoom(), message);

        expect(accepted.left).toMatchObject({ code: 'unauthorized' });
        expect(receiver.sent).toEqual([]);
        expect(reads).toEqual([]);
    });

    it('publishes a signal for a member connected to another process, which writes it without a second room read', async () => {
        const bus = createLiveWsNoticeBus();
        const serverA = await createRtcSignalingServer('sender');
        const serverB = await createRtcSignalingServer('peer-b');
        const receiver = await connectRtcSignalingReceiver(serverB);
        await installLiveWsNoticeBusSubscriber(serverA, bus, 'publisher-a');
        await installLiveWsNoticeBusSubscriber(serverB, bus, 'publisher-b');
        let reads = 0;
        installRtcSignalingWsTopic({
            service: serverA.service,
            publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            decideDelivery: deliverToOpenSocket,
            readRoom: async () => {
                reads++;
                return createRtcSignalingRoom();
            },
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
            timing: undefined
        });
        const message = createRtcSignalingMessage('offer-1');

        await serverA.service.acceptIncomingMessage(message, 'sender');

        await expect.poll(() => receiver.sent, { timeout: 2_000 }).toEqual([JSON.stringify(message)]);
        expect(reads).toBe(1);
    });

    it('publishes nothing for a recipient on another process once the sender was removed from the room', async () => {
        const bus = createLiveWsNoticeBus();
        const serverA = await createRtcSignalingServer('sender');
        const serverB = await createRtcSignalingServer('peer-b');
        const receiver = await connectRtcSignalingReceiver(serverB);
        await installLiveWsNoticeBusSubscriber(serverB, bus, 'publisher-b');
        const timing: RallarTimingEvent[] = [];
        installRtcSignalingWsTopic({
            service: serverA.service,
            publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            decideDelivery: deliverToOpenSocket,
            readRoom: async () => withMember(createRtcSignalingRoom(['receiver', 'sender']), 'sender', departed('removed')),
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
            timing: (event) => timing.push(event)
        });

        await serverA.service.acceptIncomingMessage(createRtcSignalingMessage('offer-1'), 'sender');

        await expect.poll(() => timing.length, { timeout: 2_000 }).toBe(1);
        expect(bus.published).toEqual([]);
        expect(receiver.sent).toEqual([]);
    });
});
