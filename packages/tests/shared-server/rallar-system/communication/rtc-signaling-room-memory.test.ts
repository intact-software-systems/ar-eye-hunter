import { describe, expect, it } from 'vitest';

import { installRtcSignalingWsTopic } from '@shared-server/rallar-system/communication/install-rtc-signaling-ws-topic.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { toGroupStateSnapshotRepositoryKey } from '@shared/repository/group-state-snapshots-repository.ts';
import { WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';

import { deliverToOpenSocket } from '@shared-test/shared-server/deliver-to-open-socket.ts';
import { createManualTimers } from '../../../shared/resilience/manual-timers.ts';
import {
    connectRtcSignalingReceiver,
    createLiveWsNoticeBus,
    createRtcSignalingMessage,
    createRtcSignalingRoom,
    createRtcSignalingServer,
    RTC_SIGNALING_NOTICE_CHANNEL,
    RTC_SIGNALING_ROOM
} from './rtc-signaling-relay-fixture.ts';

const OTHER_ROOM: GroupRef = { ...RTC_SIGNALING_ROOM, groupId: 'other-room' };
/** The rooms one process remembers at most; stated in D1278 and on the limits page. */
const REMEMBERED_ROOMS = 256;
/** The ruled limits with a send rate this file does not reach: one test sends a signal in each of 257 rooms. */
const UNREACHED_SEND_RATE = { perSecond: 1_000, burst: 1_000 };
const CAPACITY_LIMITS = {
    ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    sender: { ...WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender, sendRate: UNREACHED_SEND_RATE }
};
/** The lane hands a copy again within milliseconds at first, then after 1 s, 2 s and 4 s. */
const HANDED_AGAIN_TIMEOUT_MS = 10_000;

/**
 * One process holding the sender and the recipient, on a clock the test moves, whose store holds the rooms the test
 * writes. A test may take over the store's answer to one read.
 */
async function relayWithRooms(...rooms: readonly GroupSnapshot[]) {
    const scope = { applicationId: RTC_SIGNALING_ROOM.applicationId, workspaceId: RTC_SIGNALING_ROOM.workspaceId };
    const fixture = await createRtcSignalingServer('sender', {
        readAuthenticatedConnectionScope: () => ({ scope: { ...scope }, expiresAtEpochMs: Date.now() + 60_000 }),
        capacityLimits: CAPACITY_LIMITS
    });
    const receiver = await connectRtcSignalingReceiver(fixture);
    const bus = createLiveWsNoticeBus();
    const timers = createManualTimers(0);
    const wallClock = { offsetMs: 0 };
    /** How far the clock ran on while no timer could run. */
    const busy = { forMs: 0 };
    const timing: RallarTimingEvent[] = [];
    const reads: string[] = [];
    const store = new Map(rooms.map((room) => [toGroupStateSnapshotRepositoryKey(room.group), room]));
    const answers: ((stored: GroupSnapshot | undefined) => Promise<GroupSnapshot | undefined>)[] = [];
    installRtcSignalingWsTopic({
        service: fixture.service,
        publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
        decideDelivery: deliverToOpenSocket,
        readRoom: async (room) => {
            reads.push(`${room.workspaceId}/${room.groupId}`);
            const stored = store.get(toGroupStateSnapshotRepositoryKey(room));
            return await (answers.shift()?.(stored) ?? stored);
        },
        nowEpochMs: () => Date.now() + wallClock.offsetMs,
        timers: { ...timers, nowMs: () => timers.nowMs() + busy.forMs },
        timing: (event) => timing.push(event)
    });
    const hand = async (room: GroupRef, toId: string): Promise<string> => {
        const message = createRtcSignalingMessage('offer-1', { room, toId });
        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');
        return JSON.stringify(message);
    };
    /** Hands the relay one signal and answers, once its row is there, whether its recipient took it. */
    const send = async (room = RTC_SIGNALING_ROOM, toId = 'receiver'): Promise<'relayed' | 'refused'> => {
        const handedCount = timing.length;
        const signal = await hand(room, toId);
        await expect.poll(() => timing.length, { timeout: 2_000, interval: 1 }).toBe(handedCount + 1);
        expect(timing.at(-1)?.status).toBe('ok');
        const isPublished = bus.published.some((notice) => JSON.stringify(notice).includes(JSON.parse(signal).id.msgId));
        const outcome = receiver.sent.includes(signal) || isPublished ? 'relayed' : 'refused';
        expect(timing.at(-1)?.operation === 'undelivered').toBe(outcome === 'refused');
        return outcome;
    };
    const write = (room: GroupSnapshot): void => {
        store.set(toGroupStateSnapshotRepositoryKey(room.group), room);
    };
    const remove = (room: GroupRef): void => {
        store.delete(toGroupStateSnapshotRepositoryKey(room));
    };
    return { receiver, timers, wallClock, busy, scope, timing, reads, answers, hand, send, write, remove };
}

describe('the RTC signaling relay and a room it has just read', () => {
    it('relays the signals of the next second from one room read, and reads again after it', async () => {
        const { timers, reads, send } = await relayWithRooms(createRtcSignalingRoom());

        expect(await send()).toBe('relayed');
        await timers.advanceTo(500);
        expect(await send()).toBe('relayed');
        await timers.advanceTo(999);
        expect(await send()).toBe('relayed');
        expect(reads).toHaveLength(1);

        await timers.advanceTo(1_000);
        expect(await send()).toBe('relayed');
        expect(reads).toHaveLength(2);
    });

    it('counts the second from the start of the read, so that a slow read is remembered for less', async () => {
        const { timers, reads, answers, send } = await relayWithRooms(createRtcSignalingRoom());
        answers.push(async (stored) => {
            await timers.advanceTo(700);
            return stored;
        });

        expect(await send()).toBe('relayed');
        await timers.advanceTo(999);
        expect(await send()).toBe('relayed');
        expect(reads).toHaveLength(1);

        await timers.advanceTo(1_000);
        expect(await send()).toBe('relayed');
        expect(reads).toHaveLength(2);
    });

    it('does not start the second anew when a remembered room answers', async () => {
        const { timers, reads, send } = await relayWithRooms(createRtcSignalingRoom());

        for (let atMs = 0; atMs < 3_000; atMs += 300) {
            await timers.advanceTo(atMs);
            expect(await send()).toBe('relayed');
        }

        // Read at 0, 1,200 and 2,400 ms.
        expect(reads).toHaveLength(3);
    });

    it.each([['the recipient', ['sender']], ['the sender', ['receiver']]] as const)(
        'refuses the signal within one second after %s left the room, and each signal from then on',
        async (_departed, remaining) => {
            const { timers, send, write } = await relayWithRooms(createRtcSignalingRoom());
            expect(await send()).toBe('relayed');
            write(createRtcSignalingRoom([...remaining]));

            await timers.advanceTo(999);
            expect(await send()).toBe('relayed');
            await timers.advanceTo(1_000);
            expect(await send()).toBe('refused');
            expect(await send()).toBe('refused');
        }
    );

    it('refuses a guest whose access ends while the room is remembered at that moment', async () => {
        const room = createRtcSignalingRoom(['receiver', 'sender']);
        const access = { admittedAtEpochMs: Date.now() - 60_000, expiresAtEpochMs: Date.now() + 10_000 };
        const { wallClock, send } = await relayWithRooms({
            ...room,
            members: room.members.map((member) => member.principalId === 'sender' ? { ...member, guestLease: access } : member)
        });
        expect(await send()).toBe('relayed');

        wallClock.offsetMs = 9_000;
        expect(await send()).toBe('relayed');
        wallClock.offsetMs = 10_001;

        expect(await send()).toBe('refused');
    });

    it('keeps to the second when the clock of the day is set back', async () => {
        const { timers, wallClock, reads, send } = await relayWithRooms(createRtcSignalingRoom());
        expect(await send()).toBe('relayed');

        wallClock.offsetMs = -10_000;
        await timers.advanceTo(1_000);

        expect(await send()).toBe('relayed');
        expect(reads).toHaveLength(2);
    });

    it('never remembers a refusal: each signal it refuses is a room read, and a member who joins is relayed at once', async () => {
        const { reads, send, write } = await relayWithRooms(createRtcSignalingRoom(['sender']));

        expect(await send()).toBe('refused');
        expect(await send()).toBe('refused');
        expect(reads).toHaveLength(2);
        write(createRtcSignalingRoom());

        expect(await send()).toBe('relayed');
    });

    it('relays to a member who joined after the read it remembers, and remembers that member from then on', async () => {
        const { reads, send, write } = await relayWithRooms(createRtcSignalingRoom());
        expect(await send()).toBe('relayed');
        write(createRtcSignalingRoom(['sender', 'receiver', 'joined']));

        expect(await send(RTC_SIGNALING_ROOM, 'joined')).toBe('relayed');
        expect(await send(RTC_SIGNALING_ROOM, 'joined')).toBe('relayed');
        expect(await send()).toBe('relayed');
        expect(reads).toHaveLength(2);
    });

    it('goes by the newest read: one made for another pair ends what the read before it allowed', async () => {
        const { send, write } = await relayWithRooms(createRtcSignalingRoom());
        expect(await send()).toBe('relayed');
        write(createRtcSignalingRoom(['sender']));

        expect(await send(RTC_SIGNALING_ROOM, 'never-a-member')).toBe('refused');

        expect(await send()).toBe('refused');
    });

    it('forgets a room once a read finds it gone', async () => {
        const { send, remove } = await relayWithRooms(createRtcSignalingRoom());
        expect(await send()).toBe('relayed');
        remove(RTC_SIGNALING_ROOM);

        expect(await send(RTC_SIGNALING_ROOM, 'never-a-member')).toBe('refused');

        expect(await send()).toBe('refused');
    });

    it('remembers each room apart: two members of one room are none of the next by it', async () => {
        const { reads, send } = await relayWithRooms(createRtcSignalingRoom(), createRtcSignalingRoom(['sender'], OTHER_ROOM));

        expect(await send()).toBe('relayed');
        expect(await send(OTHER_ROOM)).toBe('refused');
        expect(await send()).toBe('relayed');

        expect(reads).toEqual(['workspace/signal-room', 'workspace/other-room']);
    });

    it('relays two members who move to another room without a wait, and reads that room once', async () => {
        const { reads, send, write } = await relayWithRooms(createRtcSignalingRoom());
        expect(await send()).toBe('relayed');
        write(createRtcSignalingRoom(undefined, OTHER_ROOM));

        expect(await send(OTHER_ROOM)).toBe('relayed');
        expect(await send(OTHER_ROOM)).toBe('relayed');

        expect(reads).toEqual(['workspace/signal-room', 'workspace/other-room']);
    });

    it('remembers rooms of the same name in two workspaces apart', async () => {
        const namesake: GroupRef = { ...RTC_SIGNALING_ROOM, workspaceId: 'workspace-2' };
        const { scope, reads, send } = await relayWithRooms(createRtcSignalingRoom(), createRtcSignalingRoom(['sender'], namesake));
        expect(await send()).toBe('relayed');

        scope.workspaceId = namesake.workspaceId;
        expect(await send(namesake)).toBe('refused');
        scope.workspaceId = RTC_SIGNALING_ROOM.workspaceId;
        expect(await send()).toBe('relayed');

        expect(reads).toEqual(['workspace/signal-room', 'workspace-2/signal-room']);
    });

    it('does not remember a read that failed', async () => {
        const { receiver, timing, reads, answers, hand } = await relayWithRooms(createRtcSignalingRoom());
        answers.push(() => Promise.reject(new Error('the room store is not reachable')));

        const signal = await hand(RTC_SIGNALING_ROOM, 'receiver');

        await expect.poll(() => receiver.sent, { timeout: HANDED_AGAIN_TIMEOUT_MS }).toEqual([signal]);
        expect(timing.map(({ status }) => status)).toEqual(['error', 'ok']);
        expect(reads).toHaveLength(2);
    });

    it('neither uses nor remembers an answer that came after the deadline', async () => {
        const { receiver, timers, reads, answers, hand } = await relayWithRooms(createRtcSignalingRoom());
        const late = Promise.withResolvers<GroupSnapshot | undefined>();
        answers.push(() => late.promise);
        const signal = await hand(RTC_SIGNALING_ROOM, 'receiver');
        await expect.poll(() => reads.length).toBe(1);

        await timers.advanceTo(1_000);
        late.resolve(createRtcSignalingRoom());

        await expect.poll(() => receiver.sent, { timeout: HANDED_AGAIN_TIMEOUT_MS }).toEqual([signal]);
        expect(reads).toHaveLength(2);
    });

    it('takes an answer for late by the clock, also when the process was too busy to end the wait on time', async () => {
        const { receiver, busy, timing, reads, answers, hand, write } = await relayWithRooms(createRtcSignalingRoom());
        answers.push(async (stored) => {
            busy.forMs = 1_000;
            write(createRtcSignalingRoom(['sender']));
            return stored;
        });

        await hand(RTC_SIGNALING_ROOM, 'receiver');

        await expect.poll(() => reads.length, { timeout: HANDED_AGAIN_TIMEOUT_MS }).toBe(2);
        await expect.poll(() => timing.at(-1)?.status).toBe('ok');
        expect(receiver.sent).toEqual([]);
    });

    it(`remembers ${REMEMBERED_ROOMS} rooms at most, and forgets the one remembered first`, async () => {
        const rooms = Array.from({ length: REMEMBERED_ROOMS + 1 }, (_, index) => ({ ...RTC_SIGNALING_ROOM, groupId: `room-${index}` }));
        const { reads, send } = await relayWithRooms(...rooms.map((room) => createRtcSignalingRoom(undefined, room)));
        for (const room of rooms) {
            expect(await send(room)).toBe('relayed');
        }
        expect(reads).toHaveLength(rooms.length);

        expect(await send(rooms[1])).toBe('relayed');
        expect(await send(rooms.at(-1))).toBe('relayed');
        expect(reads).toHaveLength(rooms.length);

        expect(await send(rooms[0])).toBe('relayed');
        expect(reads).toHaveLength(rooms.length + 1);
    });
});
