import { describe, expect, it } from 'vitest';

import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';

import { withGroupStatus } from '../websocket/ws-topic-room-authorizer-fixture.ts';
import { createRoomProcess } from './rtc-signal-room-fixture.ts';
import { createRtcSignalingMessage, createRtcSignalingRoom, NO_DIRECT_MESSAGE_COUNTS, RTC_SIGNALING_ROOM } from './rtc-signaling-fixture.ts';

/** One process whose store answers each room read with `room`, after it was handed one signal. */
async function deliverWithRoom(room: GroupSnapshot | undefined, message = createRtcSignalingMessage('offer-1')) {
    const process = await createRoomProcess(room === undefined ? [] : [room]);
    const accepted = await process.hand(message);
    return { ...process, accepted, message };
}

/** Neither written nor sent over a link, and counted once under its one reason. */
function expectRefused({ receiver, linked, delivery, timing }: Awaited<ReturnType<typeof deliverWithRoom>>): void {
    expect([receiver.sent, linked]).toEqual([[], []]);
    expect(delivery.getCounts()).toEqual({
        ...NO_DIRECT_MESSAGE_COUNTS,
        accepted: 1,
        dropped: { ...NO_DIRECT_MESSAGE_COUNTS.dropped, 'not-members': 1 }
    });
    expect(timing).toMatchObject([{ operation: 'undelivered', status: 'ok' }]);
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

describe('an RTC signal and the room it names', () => {
    it('is delivered between two current members of that room, with one room read', async () => {
        const { receiver, linked, reads, message, timing } = await deliverWithRoom(createRtcSignalingRoom());

        expect(receiver.sent).toEqual([toALWireText(message)]);
        expect(linked).toEqual([]);
        expect(reads).toEqual(['workspace/signal-room']);
        expect(timing).toMatchObject([{ operation: 'local-send', status: 'ok' }]);
    });

    it.each(notCurrent('sender'))('is refused when its sender %s', async (_state, room) => {
        const process = await deliverWithRoom(room);

        expectRefused(process);
        expect(process.reads).toHaveLength(1);
    });

    it.each(notCurrent('receiver'))('is refused when its recipient %s', async (_state, room) => {
        const process = await deliverWithRoom(room);

        expectRefused(process);
        expect(process.reads).toHaveLength(1);
    });

    it('is refused when the store holds no such room', async () => {
        expectRefused(await deliverWithRoom(undefined));
    });

    it('is refused when the room read answers another room than the one it names', async () => {
        const process = await createRoomProcess([]);
        process.answers.push(async () => createRtcSignalingRoom(undefined, { ...RTC_SIGNALING_ROOM, groupId: 'another-room' }));

        expect(await process.send()).toBe('refused');
        expect(process.delivery.getCounts().dropped['not-members']).toBe(1);
    });

    it.each(['archived', 'deleted'] as const)('is refused when that room is %s', async (status) => {
        const room = createRtcSignalingRoom();

        expectRefused(await deliverWithRoom({ ...room, group: withGroupStatus(room.group, status) }));
    });

    it('is refused when that room is past its expiry', async () => {
        const room = createRtcSignalingRoom();

        expectRefused(await deliverWithRoom({ ...room, group: { ...room.group, expiresAtEpochMs: Date.now() - 1 } }));
    });

    it('is delivered for a guest while the guest\'s access lasts, and refused once that access has ended', async () => {
        const now = Date.now();
        const asGuest = (expiresAtEpochMs: number) => (member: GroupMember): GroupMember => ({
            ...member,
            guestLease: { admittedAtEpochMs: now - 60_000, expiresAtEpochMs }
        });
        const room = createRtcSignalingRoom(['receiver', 'sender']);

        const admitted = await deliverWithRoom(withMember(room, 'sender', asGuest(now + 60_000)));

        expect(admitted.receiver.sent).toEqual([toALWireText(admitted.message)]);
        expectRefused(await deliverWithRoom(withMember(room, 'sender', asGuest(now - 1))));
    });

    it('is delivered for a spectator: a spectator is a current member, though it sends no application data', async () => {
        const room = createRtcSignalingRoom(['receiver', 'sender']);
        const { receiver, message } = await deliverWithRoom(
            withMember(room, 'sender', (member) => ({ ...member, role: 'spectator' }))
        );

        expect(receiver.sent).toEqual([toALWireText(message)]);
    });

    it.each(['forming', 'planned', 'connecting', 'reconnecting'] as const)(
        'is delivered in a room that is %s: signals are how its connections come up',
        async (lifecycleState) => {
            const room = createRtcSignalingRoom();
            const { receiver, message } = await deliverWithRoom({ ...room, group: { ...room.group, lifecycleState } });

            expect(receiver.sent).toEqual([toALWireText(message)]);
        }
    );

    it.each([{ workspaceId: 'another-workspace' }, { applicationId: 'another-application' }])(
        'is refused at its arrival when that room is outside the scope its sender authenticated in, and no room is read: %o',
        async (scope) => {
            const { accepted, delivery, receiver, reads } = await deliverWithRoom(
                createRtcSignalingRoom(),
                createRtcSignalingMessage('offer-1', { room: { ...RTC_SIGNALING_ROOM, ...scope } })
            );

            expect(accepted.left).toMatchObject({ code: 'unauthorized' });
            expect(receiver.sent).toEqual([]);
            expect(reads).toEqual([]);
            expect(delivery.getCounts()).toEqual(NO_DIRECT_MESSAGE_COUNTS);
        }
    );

    it('leaves over the links for a member connected to another process, which writes it without a room read of its own', async () => {
        const senderProcess = await createRoomProcess([createRtcSignalingRoom(['sender', 'elsewhere'])]);
        const message = createRtcSignalingMessage('offer-1', { toId: 'elsewhere' });
        await senderProcess.hand(message);
        expect(senderProcess.linked).toEqual([toALWireText(message)]);
        expect(senderProcess.reads).toHaveLength(1);

        const recipientProcess = await createRoomProcess([]);
        const toReceiver = createRtcSignalingMessage('offer-2');
        await recipientProcess.delivery.receive({
            peerStreamId: 'server-b',
            scope: { ...recipientProcess.scope },
            recipientSessionIds: ['receiver'],
            message: JSON.parse(JSON.stringify(toReceiver))
        });
        expect(recipientProcess.receiver.sent).toEqual([toALWireText(toReceiver)]);
        expect(recipientProcess.reads).toEqual([]);
    });

    it('leaves over no link for a recipient on another process once its sender was removed from the room', async () => {
        const room = createRtcSignalingRoom(['elsewhere', 'sender']);

        expectRefused(
            await deliverWithRoom(
                withMember(room, 'sender', departed('removed')),
                createRtcSignalingMessage('offer-1', { toId: 'elsewhere' })
            )
        );
    });

    it('is dropped when it names no room, as a message no ingress lets through', async () => {
        const { delivery, receiver, reads } = await createRoomProcess([createRtcSignalingRoom()]);
        const message = createRtcSignalingMessage('offer-1');

        await delivery.accept(
            { ...message, targets: { mode: 'unicast', toPeerId: 'receiver' } },
            { applicationId: RTC_SIGNALING_ROOM.applicationId, workspaceId: RTC_SIGNALING_ROOM.workspaceId }
        );

        expect(delivery.getCounts().dropped.invalid).toBe(1);
        expect([receiver.sent, reads]).toEqual([[], []]);
    });
});
