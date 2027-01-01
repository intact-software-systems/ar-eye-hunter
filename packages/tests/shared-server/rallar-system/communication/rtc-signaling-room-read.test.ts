import { describe, expect, it, vi } from 'vitest';

import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import { createRoomProcess, type RoomProcess } from './rtc-signal-room-fixture.ts';
import { createRtcSignalingMessage, createRtcSignalingRoom, RTC_SIGNALING_ROOM } from './rtc-signaling-fixture.ts';

const OTHER_ROOM: GroupRef = { ...RTC_SIGNALING_ROOM, groupId: 'other-room' };
/** How long the room is left alone after a failed read of it. */
const FAILED_READ_PAUSE_MS = 250;

type HeldRead = PromiseWithResolvers<GroupSnapshot | undefined>;

/** Lets every step that waits for nothing outside the process be taken. */
async function settle(): Promise<void> {
    await new Promise((resolve) => setImmediate(resolve));
}

/** Holds the process's next reads until the test answers them; the store takes each up after `takenUpAfterMs`. */
function holdReads(process: RoomProcess, count: number, takenUpAfterMs = 0): readonly HeldRead[] {
    const { answers } = process;
    process.takeUp.afterMs = takenUpAfterMs;
    const held = Array.from({ length: count }, () => Promise.withResolvers<GroupSnapshot | undefined>());
    answers.push(...held.map((read) => () => read.promise));
    return held;
}

function toText(messages: readonly object[]): string[] {
    return messages.map((message) => toALWireText(message));
}

describe('RTC signals that wait for a room read', () => {
    it('share one read when they arrive together, and each pair keeps the order it sent in', async () => {
        const process = await createRoomProcess([createRtcSignalingRoom(['sender', 'receiver', 'elsewhere'])]);
        const [read] = holdReads(process, 1);
        const toReceiver = ['offer-1', 'offer-2', 'offer-3'].map((offerId) => createRtcSignalingMessage(offerId));
        const toElsewhere = ['offer-4', 'offer-5'].map((offerId) => createRtcSignalingMessage(offerId, { toId: 'elsewhere' }));

        const handed = Promise.all([...toReceiver, ...toElsewhere].map((message) => process.hand(message)));
        await settle();
        expect([process.receiver.sent, process.linked, process.reads.length]).toEqual([[], [], 1]);
        expect(process.delivery.getCounts().waiting).toEqual({ messages: 5, bytes: expect.any(Number) });
        read.resolve(createRtcSignalingRoom(['sender', 'receiver', 'elsewhere']));
        await handed;
        expect(process.delivery.getCounts().waiting).toEqual({ messages: 0, bytes: 0 });

        expect(process.receiver.sent).toEqual(toText(toReceiver));
        expect(process.linked).toEqual(toText(toElsewhere));
        expect(process.reads).toHaveLength(1);
        expect(process.timers.pendingCount()).toBe(0);
    });

    it('are all refused by the one read that started after they arrived', async () => {
        const process = await createRoomProcess([createRtcSignalingRoom(['sender'])]);

        await Promise.all(['offer-1', 'offer-2', 'offer-3'].map((offerId) => process.hand(createRtcSignalingMessage(offerId))));

        expect(process.delivery.getCounts().dropped['not-members']).toBe(3);
        expect(process.reads).toHaveLength(1);
    });

    it('are not refused by a read that started before they arrived: who just joined gets a read of their own', async () => {
        const process = await createRoomProcess([createRtcSignalingRoom(['sender'])]);
        const [beforeJoin] = holdReads(process, 1);
        const early = createRtcSignalingMessage('early');
        const afterJoin = createRtcSignalingMessage('after-join', { toId: 'joiner' });

        const handedEarly = process.hand(early);
        await settle();
        process.write(createRtcSignalingRoom(['sender', 'joiner']));
        const handedAfterJoin = process.hand(afterJoin);
        beforeJoin.resolve(createRtcSignalingRoom(['sender']));
        await Promise.all([handedEarly, handedAfterJoin]);

        expect([process.hasLeft(early), process.hasLeft(afterJoin)]).toEqual([false, true]);
        expect(process.reads).toHaveLength(2);
    });

    it('never see an older reading after a newer one: a room is read by one read at a time', async () => {
        const members = createRtcSignalingRoom(['sender', 'receiver', 'another']);
        const process = await createRoomProcess([members]);
        const [first] = holdReads(process, 1);

        const early = process.send();
        await settle();
        await process.timers.advanceTo(100);
        process.write(createRtcSignalingRoom(['sender']));
        const late = process.send(undefined, 'another');
        await settle();
        expect(process.reads).toHaveLength(1);
        await process.timers.advanceTo(900);
        first.resolve(members);
        expect([await early, await late]).toEqual(['delivered', 'delivered']);

        // The reading answers until one second after the moment it is current at, however late the answer came.
        await process.timers.advanceTo(999);
        expect(await process.send()).toBe('delivered');
        await process.timers.advanceTo(1_000);
        expect(await process.send()).toBe('refused');
    });

    it('wait on when the read took a second or longer, and pass by the next one that shows both members', async () => {
        const process = await createRoomProcess([createRtcSignalingRoom()]);
        const [late, next] = holdReads(process, 2);
        const message = createRtcSignalingMessage('offer-1');

        const handed = process.hand(message);
        await settle();
        await process.timers.advanceTo(1_000);
        late.resolve(createRtcSignalingRoom());
        await settle();
        expect([process.hasLeft(message), process.reads.length]).toEqual([false, 2]);
        next.resolve(createRtcSignalingRoom());
        await handed;

        expect(process.hasLeft(message)).toBe(true);
        expect(process.roomCheck.getLateReadCount()).toBe(1);
    });

    it('do not count how long the read waited before the store took it up: only its answer ages', async () => {
        const process = await createRoomProcess([createRtcSignalingRoom()]);
        const [queued] = holdReads(process, 1, 5_000);

        const sent = process.send();
        await settle();
        await process.timers.advanceTo(5_010);
        queued.resolve(createRtcSignalingRoom());
        expect(await sent).toBe('delivered');

        process.write(createRtcSignalingRoom(['sender']));
        await process.timers.advanceTo(5_999);
        expect(await process.send()).toBe('delivered');
        await process.timers.advanceTo(6_000);
        expect(await process.send()).toBe('refused');
        expect(process.roomCheck.getLateReadCount()).toBe(0);
    });

    it('are delivered by a read that begins to answer only after five seconds', async () => {
        const process = await createRoomProcess([createRtcSignalingRoom()]);
        const [slow] = holdReads(process, 1, 5_000);

        const sent = process.send();
        await settle();
        process.timeOfDay.offsetMs = 5_000;
        await process.timers.advanceTo(5_000);
        slow.resolve(createRtcSignalingRoom());

        expect(await sent).toBe('delivered');
    });

    it('are refused when the recipient has left by the read after a late one', async () => {
        const process = await createRoomProcess([createRtcSignalingRoom(['sender'])]);
        const [late] = holdReads(process, 1);

        const sent = process.send();
        await settle();
        await process.timers.advanceTo(1_000);
        late.resolve(createRtcSignalingRoom());

        expect(await sent).toBe('refused');
        expect(process.reads).toHaveLength(2);
    });

    it('wait on when the read failed, and the room is read again after a pause', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const process = await createRoomProcess([createRtcSignalingRoom()]);
        process.answers.push(() => Promise.reject(new Error('the room store is not reachable')));
        const messages = ['offer-1', 'offer-2'].map((offerId) => createRtcSignalingMessage(offerId));

        const handed = Promise.all(messages.map((message) => process.hand(message)));
        await settle();
        await process.timers.advanceTo(FAILED_READ_PAUSE_MS - 1);
        await settle();
        expect([process.receiver.sent, process.reads.length]).toEqual([[], 1]);
        await process.timers.advanceTo(FAILED_READ_PAUSE_MS);
        await handed;

        expect(process.receiver.sent).toEqual(toText(messages));
        expect(process.reads).toHaveLength(2);
    });

    it('are dropped as expired once their deadline has passed, and start no further read', async () => {
        const process = await createRoomProcess([createRtcSignalingRoom()]);
        const [silent] = holdReads(process, 1);

        const sent = process.send();
        await settle();
        process.timeOfDay.offsetMs = 30_001;
        await process.timers.advanceTo(30_001);
        silent.resolve(createRtcSignalingRoom());

        expect(await sent).toBe('refused');
        expect(process.delivery.getCounts().dropped.expired).toBe(1);
        expect(process.reads).toHaveLength(1);
        expect(process.timing).toMatchObject([{ operation: 'expired-before-dispatch' }]);
    });

    it('wait 30 seconds at most, however far off the deadline they carry is', async () => {
        const process = await createRoomProcess([createRtcSignalingRoom()]);
        const [silent] = holdReads(process, 1);
        const message = createRtcSignalingMessage('offer-1', { ttlMs: 58_000 });

        const handed = process.hand(message);
        await settle();
        process.timeOfDay.offsetMs = 30_001;
        await process.timers.advanceTo(30_001);
        silent.resolve(createRtcSignalingRoom());
        await handed;

        expect([process.hasLeft(message), process.delivery.getCounts().dropped.expired]).toEqual([false, 1]);
    });

    it('are all refused by a read that waited for its turn, also those that arrived while it waited', async () => {
        const process = await createRoomProcess([createRtcSignalingRoom(['sender'], OTHER_ROOM)], { databaseConnections: 1 });
        const [silent] = holdReads(process, 1);

        const first = process.send(RTC_SIGNALING_ROOM, 'first');
        await settle();
        const before = process.send(OTHER_ROOM, 'before');
        await settle();
        const meanwhile = process.send(OTHER_ROOM, 'meanwhile');
        await settle();
        silent.resolve(createRtcSignalingRoom(['sender']));

        expect(await Promise.all([first, before, meanwhile])).toEqual(['refused', 'refused', 'refused']);
        expect(process.reads).toHaveLength(2);
    });

    it('have the outage of their room\'s read reported once for all of them, by the name and code of its first error alone', async () => {
        const reported = vi.spyOn(console, 'error').mockImplementation(() => {});
        const process = await createRoomProcess([createRtcSignalingRoom(), createRtcSignalingRoom(['sender', 'elsewhere'], OTHER_ROOM)]);
        const failure = Object.assign(new Error('select $1: room-id'), { name: 'PostgresError', code: '57014' });
        const failNextReads = (count: number): void => {
            process.answers.push(...Array.from({ length: count }, () => () => Promise.reject(failure)));
        };
        const waitOutPauses = async (count: number): Promise<void> => {
            for (let pause = 0; pause < count; pause += 1) {
                await settle();
                await process.timers.advanceTo(process.timers.nowMs() + FAILED_READ_PAUSE_MS);
            }
        };

        failNextReads(8);
        const sent = [process.send(), process.send(), process.send(OTHER_ROOM, 'elsewhere')];
        await waitOutPauses(4);
        expect(await Promise.all(sent)).toEqual(['delivered', 'delivered', 'delivered']);
        expect(process.reads).toHaveLength(10);
        expect(reported.mock.calls.map(([, error]) => error)).toEqual([1, 2].map(() => ({ name: 'PostgresError', code: '57014' })));

        failNextReads(1);
        await process.timers.advanceTo(process.timers.nowMs() + 1_000);
        const sentLater = process.send();
        await waitOutPauses(1);
        expect(await sentLater).toBe('delivered');
        expect(reported).toHaveBeenCalledTimes(3);
        expect(JSON.stringify(reported.mock.calls)).not.toContain('room-id');
    });

    it('are dropped when the process stops: no room is read any more, and what the end of a read says is not reported', async () => {
        const reported = vi.spyOn(console, 'error').mockImplementation(() => {});
        const rooms = [RTC_SIGNALING_ROOM, OTHER_ROOM, { ...OTHER_ROOM, groupId: 'third-room' }];
        const process = await createRoomProcess(
            rooms.map((room) => createRtcSignalingRoom(['sender', room.groupId], room)),
            { databaseConnections: 3 }
        );
        const held = holdReads(process, 2);
        const sent = Promise.all(rooms.map((room) => process.send(room, room.groupId)));
        await settle();

        process.roomCheck.stop();
        held.forEach((read) => read.reject(Object.assign(new Error('closed'), { code: 'CONNECTION_ENDED' })));

        expect(await sent).toEqual(['refused', 'refused', 'refused']);
        expect(await process.send(RTC_SIGNALING_ROOM, RTC_SIGNALING_ROOM.groupId)).toBe('refused');
        expect(process.reads).toHaveLength(2);
        expect(process.delivery.getCounts().waiting.messages).toBe(0);
        expect(reported).not.toHaveBeenCalled();
    });

    it('of one room do not hold those of another whose read does not answer', async () => {
        const process = await createRoomProcess([createRtcSignalingRoom(), createRtcSignalingRoom(undefined, OTHER_ROOM)]);
        const [silent] = holdReads(process, 1);

        const waiting = process.send(RTC_SIGNALING_ROOM);
        await settle();
        // To another recipient: the signals of one pair keep their order across rooms.
        process.write(createRtcSignalingRoom(['sender', 'elsewhere'], OTHER_ROOM));
        expect(await process.send(OTHER_ROOM, 'elsewhere')).toBe('delivered');

        silent.resolve(createRtcSignalingRoom());
        expect(await waiting).toBe('delivered');
    });

    it.each([
        { databaseConnections: 1, readsAtOnce: 1 },
        { databaseConnections: 2, readsAtOnce: 1 },
        { databaseConnections: 5, readsAtOnce: 4 },
        { databaseConnections: 10, readsAtOnce: 9 }
    ])(
        'have $readsAtOnce rooms read at once with $databaseConnections connections, and the next when one of those reads ends',
        async ({ databaseConnections, readsAtOnce }) => {
            const rooms = Array.from({ length: readsAtOnce + 1 }, (_, index) => ({ ...RTC_SIGNALING_ROOM, groupId: `room-${index}` }));
            const process = await createRoomProcess(
                rooms.map((room, index) => createRtcSignalingRoom(['sender', `member-${index}`], room)),
                { databaseConnections }
            );
            const held = holdReads(process, readsAtOnce);

            const sent = Promise.all(rooms.map((room, index) => process.send(room, `member-${index}`)));
            await settle();
            expect(process.reads).toHaveLength(readsAtOnce);
            held[0].resolve(createRtcSignalingRoom(['sender', 'member-0'], rooms[0]));
            await settle();
            expect(process.reads).toHaveLength(readsAtOnce + 1);
            held.slice(1).forEach((read, index) => read.resolve(createRtcSignalingRoom(['sender', `member-${index + 1}`], rooms[index + 1])));

            expect(await sent).toEqual(rooms.map(() => 'delivered'));
        }
    );
});
