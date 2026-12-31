import { describe, expect, it } from 'vitest';

import type { GroupRef } from '@shared/api/group-types.ts';
import { WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';

import { createRoomProcess } from './rtc-signal-room-fixture.ts';
import { createRtcSignalingRoom, RTC_SIGNALING_ROOM } from './rtc-signaling-fixture.ts';

const OTHER_ROOM: GroupRef = { ...RTC_SIGNALING_ROOM, groupId: 'other-room' };
/** The rooms one process remembers at most; stated in D1278 and on the limits page. */
const REMEMBERED_ROOMS = 256;
/** The ruled limits with a send rate this file does not reach: one test sends a signal in each of 257 rooms. */
const UNREACHED_SEND_RATE = { perSecond: 1_000, burst: 1_000 };
const CAPACITY_LIMITS = {
    ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    sender: { ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender, sendRate: UNREACHED_SEND_RATE }
};

describe('the RTC signal delivery and a room it has just read', () => {
    it('delivers the signals of the next second from one room read, and reads again after it', async () => {
        const { timers, reads, send } = await createRoomProcess([createRtcSignalingRoom()]);

        expect(await send()).toBe('delivered');
        await timers.advanceTo(500);
        expect(await send()).toBe('delivered');
        await timers.advanceTo(999);
        expect(await send()).toBe('delivered');
        expect(reads).toHaveLength(1);

        await timers.advanceTo(1_000);
        expect(await send()).toBe('delivered');
        expect(reads).toHaveLength(2);
    });

    it('writes a signal in the turn it arrived while its room is remembered', async () => {
        const { receiver, send } = await createRoomProcess([createRtcSignalingRoom()]);
        await send();

        let writtenBeforeTurnEnded: number | undefined;
        setImmediate(() => writtenBeforeTurnEnded = receiver.sent.length);
        void send();
        await expect.poll(() => writtenBeforeTurnEnded).toBeDefined();

        expect(writtenBeforeTurnEnded).toBe(2);
    });

    it('counts the second from the moment the read is current at, so that a slow read is remembered for less', async () => {
        const { timers, reads, answers, send } = await createRoomProcess([createRtcSignalingRoom()]);
        answers.push(async (stored) => {
            await timers.advanceTo(700);
            return stored;
        });

        expect(await send()).toBe('delivered');
        await timers.advanceTo(999);
        expect(await send()).toBe('delivered');
        expect(reads).toHaveLength(1);

        await timers.advanceTo(1_000);
        expect(await send()).toBe('delivered');
        expect(reads).toHaveLength(2);
    });

    it('does not start the second anew when a remembered room answers', async () => {
        const { timers, reads, send } = await createRoomProcess([createRtcSignalingRoom()]);

        for (let atMs = 0; atMs < 3_000; atMs += 300) {
            await timers.advanceTo(atMs);
            expect(await send()).toBe('delivered');
        }

        // Read at 0, 1,200 and 2,400 ms.
        expect(reads).toHaveLength(3);
    });

    it.each([['the recipient', ['sender']], ['the sender', ['receiver']]] as const)(
        'refuses the signal within one second after %s left the room, and each signal from then on',
        async (_departed, remaining) => {
            const { timers, send, write } = await createRoomProcess([createRtcSignalingRoom()]);
            expect(await send()).toBe('delivered');
            write(createRtcSignalingRoom([...remaining]));

            await timers.advanceTo(999);
            expect(await send()).toBe('delivered');
            await timers.advanceTo(1_000);
            expect(await send()).toBe('refused');
            expect(await send()).toBe('refused');
        }
    );

    it('refuses a guest whose access ends while the room is remembered at that moment', async () => {
        const room = createRtcSignalingRoom(['receiver', 'sender']);
        const access = { admittedAtEpochMs: Date.now() - 60_000, expiresAtEpochMs: Date.now() + 10_000 };
        const { timeOfDay, send } = await createRoomProcess([{
            ...room,
            members: room.members.map((member) => member.principalId === 'sender' ? { ...member, guestLease: access } : member)
        }]);
        expect(await send()).toBe('delivered');

        timeOfDay.offsetMs = 9_000;
        expect(await send()).toBe('delivered');
        timeOfDay.offsetMs = 10_001;

        expect(await send()).toBe('refused');
    });

    it('keeps to the second when the clock of the day is set back', async () => {
        const { timers, timeOfDay, reads, send } = await createRoomProcess([createRtcSignalingRoom()]);
        expect(await send()).toBe('delivered');

        timeOfDay.offsetMs = -10_000;
        await timers.advanceTo(1_000);

        expect(await send()).toBe('delivered');
        expect(reads).toHaveLength(2);
    });

    it('never remembers a refusal: each signal it refuses is a room read, and a member who joins is let through at once', async () => {
        const { reads, send, write } = await createRoomProcess([createRtcSignalingRoom(['sender'])]);

        expect(await send()).toBe('refused');
        expect(await send()).toBe('refused');
        expect(reads).toHaveLength(2);
        write(createRtcSignalingRoom());

        expect(await send()).toBe('delivered');
    });

    it('delivers to a member who joined after the read it remembers, and remembers that member from then on', async () => {
        const { reads, send, write } = await createRoomProcess([createRtcSignalingRoom()]);
        expect(await send()).toBe('delivered');
        write(createRtcSignalingRoom(['sender', 'receiver', 'joined']));

        expect(await send(RTC_SIGNALING_ROOM, 'joined')).toBe('delivered');
        expect(await send(RTC_SIGNALING_ROOM, 'joined')).toBe('delivered');
        expect(await send()).toBe('delivered');
        expect(reads).toHaveLength(2);
    });

    it('goes by the newest read: one made for another pair ends what the read before it allowed', async () => {
        const { send, write } = await createRoomProcess([createRtcSignalingRoom()]);
        expect(await send()).toBe('delivered');
        write(createRtcSignalingRoom(['sender']));

        expect(await send(RTC_SIGNALING_ROOM, 'never-a-member')).toBe('refused');

        expect(await send()).toBe('refused');
    });

    it('forgets a room once a read finds it gone', async () => {
        const { send, remove } = await createRoomProcess([createRtcSignalingRoom()]);
        expect(await send()).toBe('delivered');
        remove(RTC_SIGNALING_ROOM);

        expect(await send(RTC_SIGNALING_ROOM, 'never-a-member')).toBe('refused');

        expect(await send()).toBe('refused');
    });

    it('remembers each room apart: two members of one room are none of the next by it', async () => {
        const { reads, send } = await createRoomProcess([createRtcSignalingRoom(), createRtcSignalingRoom(['sender'], OTHER_ROOM)]);

        expect(await send()).toBe('delivered');
        expect(await send(OTHER_ROOM)).toBe('refused');
        expect(await send()).toBe('delivered');

        expect(reads).toEqual(['workspace/signal-room', 'workspace/other-room']);
    });

    it('delivers two members who move to another room without a wait, and reads that room once', async () => {
        const { reads, send, write } = await createRoomProcess([createRtcSignalingRoom()]);
        expect(await send()).toBe('delivered');
        write(createRtcSignalingRoom(undefined, OTHER_ROOM));

        expect(await send(OTHER_ROOM)).toBe('delivered');
        expect(await send(OTHER_ROOM)).toBe('delivered');

        expect(reads).toEqual(['workspace/signal-room', 'workspace/other-room']);
    });

    it('remembers rooms of the same name in two workspaces apart', async () => {
        const namesake: GroupRef = { ...RTC_SIGNALING_ROOM, workspaceId: 'workspace-2' };
        const { scope, reads, send } = await createRoomProcess([createRtcSignalingRoom(), createRtcSignalingRoom(['sender'], namesake)]);
        expect(await send()).toBe('delivered');

        scope.workspaceId = namesake.workspaceId;
        expect(await send(namesake)).toBe('refused');
        scope.workspaceId = RTC_SIGNALING_ROOM.workspaceId;
        expect(await send()).toBe('delivered');

        expect(reads).toEqual(['workspace/signal-room', 'workspace-2/signal-room']);
    });

    it(`remembers ${REMEMBERED_ROOMS} rooms at most, and forgets the one remembered first`, async () => {
        const rooms = Array.from({ length: REMEMBERED_ROOMS + 1 }, (_, index) => ({ ...RTC_SIGNALING_ROOM, groupId: `room-${index}` }));
        const { reads, send } = await createRoomProcess(rooms.map((room) => createRtcSignalingRoom(undefined, room)), { capacityLimits: CAPACITY_LIMITS });
        for (const room of rooms) {
            expect(await send(room)).toBe('delivered');
        }
        expect(reads).toHaveLength(rooms.length);

        expect(await send(rooms[1])).toBe('delivered');
        expect(await send(rooms.at(-1))).toBe('delivered');
        expect(reads).toHaveLength(rooms.length);

        expect(await send(rooms[0])).toBe('delivered');
        expect(reads).toHaveLength(rooms.length + 1);
    });
});
