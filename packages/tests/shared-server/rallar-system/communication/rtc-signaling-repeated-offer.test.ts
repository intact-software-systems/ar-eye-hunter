import { describe, expect, it } from 'vitest';

import { installRtcSignalingWsTopic } from '@shared-server/rallar-system/communication/install-rtc-signaling-ws-topic.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { deliverToOpenSocket } from '@shared-test/shared-server/deliver-to-open-socket.ts';
import {
    connectRtcSignalingReceiver,
    createLiveWsNoticeBus,
    createRtcSignalingMessage,
    createRtcSignalingRoom,
    createRtcSignalingServer,
    RTC_SIGNALING_NOTICE_CHANNEL,
    RTC_SIGNALING_ROOM
} from './rtc-signaling-relay-fixture.ts';

const OTHER_SHARED_ROOM: GroupRef = { ...RTC_SIGNALING_ROOM, groupId: 'other-shared-room' };

/** One process holding both sessions, whose store answers with the members the test gives each room. */
async function relayBetweenRooms(...rooms: readonly GroupSnapshot[]) {
    const fixture = await createRtcSignalingServer('sender');
    const receiver = await connectRtcSignalingReceiver(fixture);
    const bus = createLiveWsNoticeBus();
    const timing: RallarTimingEvent[] = [];
    const reads: string[] = [];
    const store = new Map(rooms.map((room) => [room.group.groupId, room]));
    installRtcSignalingWsTopic({
        service: fixture.service,
        publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
        decideDelivery: deliverToOpenSocket,
        readRoom: async ({ groupId }) => {
            reads.push(groupId);
            return store.get(groupId);
        },
        nowEpochMs: Date.now,
        timers: createDefaultTimers(),
        timing: (event) => timing.push(event)
    });
    /** Hands the relay the offer or a copy of it, which the page sends as a message of its own, and waits for its row. */
    const send = async (options: { readonly isRepeated: boolean; readonly room?: GroupRef; }): Promise<string> => {
        const handedCount = timing.length;
        const message = createRtcSignalingMessage('offer-1', options);
        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');
        await expect.poll(() => timing.length, { timeout: 2_000 }).toBe(handedCount + 1);
        return JSON.stringify(message);
    };
    const write = (room: GroupSnapshot): void => {
        store.set(room.group.groupId, room);
    };
    return { receiver, bus, timing, reads, send, write };
}

describe('the RTC signaling relay and an offer that is sent again', () => {
    it('relays the copy that names another shared room, once the first room no longer has both members', async () => {
        const { receiver, bus, reads, send } = await relayBetweenRooms(
            createRtcSignalingRoom(['sender']),
            createRtcSignalingRoom(undefined, OTHER_SHARED_ROOM)
        );

        await send({ isRepeated: false });
        expect(receiver.sent).toEqual([]);
        const copy = await send({ isRepeated: true, room: OTHER_SHARED_ROOM });

        expect(receiver.sent).toEqual([copy]);
        expect(bus.published).toEqual([]);
        expect(reads).toEqual([RTC_SIGNALING_ROOM.groupId, OTHER_SHARED_ROOM.groupId]);
    });

    it('relays the copy of an offer it refused, once the recipient has joined the room', async () => {
        const { receiver, send, write } = await relayBetweenRooms(createRtcSignalingRoom(['sender']));

        await send({ isRepeated: false });
        expect(receiver.sent).toEqual([]);
        write(createRtcSignalingRoom());
        const copy = await send({ isRepeated: true });

        expect(receiver.sent).toEqual([copy]);
    });

    it('neither writes nor publishes the copy of an offer it relayed, once a member has left the room', async () => {
        const { receiver, bus, timing, send, write } = await relayBetweenRooms(createRtcSignalingRoom());

        const offer = await send({ isRepeated: false });
        write(createRtcSignalingRoom(['receiver']));
        await send({ isRepeated: true });

        expect(timing.map(({ operation, status }) => ({ operation, status }))).toEqual([
            { operation: 'local-send', status: 'ok' },
            { operation: 'undelivered', status: 'ok' }
        ]);
        expect(receiver.sent).toEqual([offer]);
        expect(bus.published).toEqual([]);
    });

    it('reads the room once for the offer and once for each copy', async () => {
        const { receiver, reads, send } = await relayBetweenRooms(createRtcSignalingRoom());

        const sent = [await send({ isRepeated: false })];
        for (let copy = 1; copy <= 4; copy++) {
            sent.push(await send({ isRepeated: true }));
        }

        expect(receiver.sent).toEqual(sent);
        expect(reads).toHaveLength(5);
    });
});
