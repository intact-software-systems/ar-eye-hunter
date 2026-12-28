import { describe, expect, it, onTestFinished } from 'vitest';

import { installRtcSignalingWsTopic } from '@shared-server/rallar-system/communication/install-rtc-signaling-ws-topic.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { Timers } from '@shared/resilience/timers.ts';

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

const SILENT_ROOM = RTC_SIGNALING_ROOM;
const OTHER_ROOM: GroupRef = { ...RTC_SIGNALING_ROOM, groupId: 'other-room' };
/** The lane hands a copy again within milliseconds at first, then after 1 s, 2 s and 4 s. */
const HANDED_AGAIN_TIMEOUT_MS = 10_000;

/** Deadlines that expire when the test says so, on a clock that only an expiry moves. */
class ManualDeadlines implements Timers {
    readonly delaysMs: number[] = [];
    private elapsedMs = 0;
    private readonly pending = new Set<() => void | Promise<void>>();

    nowMs = (): number => this.elapsedMs;

    schedule(run: () => void | Promise<void>, delayMs: number): () => void {
        this.delaysMs.push(delayMs);
        this.pending.add(run);
        return () => this.pending.delete(run);
    }

    /** Ends the wait of each read that has not answered. */
    expire(): void {
        this.elapsedMs += 1_000;
        for (const run of [...this.pending]) {
            this.pending.delete(run);
            void run();
        }
    }
}

/** One process whose store answers every room but the silent one, whose reads wait for the test to settle them. */
async function relayBesideSilentRoom() {
    const fixture = await createRtcSignalingServer('sender');
    const receiver = await connectRtcSignalingReceiver(fixture);
    const bus = createLiveWsNoticeBus();
    const deadlines = new ManualDeadlines();
    const timing: RallarTimingEvent[] = [];
    const silentReads: PromiseWithResolvers<GroupSnapshot | undefined>[] = [];
    installRtcSignalingWsTopic({
        service: fixture.service,
        publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
        decideDelivery: deliverToOpenSocket,
        readRoom: async (room) => {
            if (room.groupId !== SILENT_ROOM.groupId) {
                return createRtcSignalingRoom(undefined, room);
            }
            const read = Promise.withResolvers<GroupSnapshot | undefined>();
            silentReads.push(read);
            return await read.promise;
        },
        nowEpochMs: Date.now,
        timers: deadlines,
        timing: (event) => timing.push(event)
    });
    const send = async (offerId: string, room: GroupRef, isRepeated = false): Promise<string> => {
        const message = createRtcSignalingMessage(offerId, { room, isRepeated });
        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');
        return JSON.stringify(message);
    };
    return { receiver, bus, deadlines, timing, silentReads, send };
}

/** The same process once the deadline of the silent room's first read has passed. */
async function relayWithOverdueRead() {
    const scene = await relayBesideSilentRoom();
    const signal = await scene.send('silent', SILENT_ROOM);
    await expect.poll(() => scene.silentReads.length).toBe(1);
    scene.deadlines.expire();
    await expect.poll(() => scene.timing.length).toBeGreaterThanOrEqual(1);
    return { ...scene, signal };
}

describe('the RTC signaling relay and a room read that does not answer', () => {
    it('holds the signals of other rooms for one second at most', async () => {
        const { receiver, deadlines, silentReads, send } = await relayBesideSilentRoom();
        await send('silent', SILENT_ROOM);
        await expect.poll(() => silentReads.length).toBe(1);
        const other = await send('other', OTHER_ROOM);
        expect(receiver.sent).toEqual([]);

        deadlines.expire();

        await expect.poll(() => receiver.sent).toEqual([other]);
        expect(new Set(deadlines.delaysMs)).toEqual(new Set([1_000]));
    });

    it('neither writes nor publishes the signal while its read is unanswered, on each hand-over of the copy', async () => {
        const { receiver, bus, timing } = await relayWithOverdueRead();

        await expect.poll(() => timing.length, { timeout: HANDED_AGAIN_TIMEOUT_MS }).toBeGreaterThanOrEqual(5);
        expect(timing.map(({ operation, status }) => ({ operation, status })))
            .toEqual(timing.map(() => ({ operation: 'undelivered', status: 'error' })));
        expect(receiver.sent).toEqual([]);
        expect(bus.published).toEqual([]);
    });

    it('starts no second read for a room whose read is overdue, and holds other rooms no further for its signals', async () => {
        const { receiver, deadlines, silentReads, timing, send } = await relayWithOverdueRead();

        await send('silent-2', SILENT_ROOM);
        await send('silent-3', SILENT_ROOM);
        const other = await send('other', OTHER_ROOM);

        await expect.poll(() => receiver.sent).toEqual([other]);
        await expect.poll(() => timing.length, { timeout: HANDED_AGAIN_TIMEOUT_MS }).toBeGreaterThanOrEqual(8);
        expect(silentReads).toHaveLength(1);
        // The silent room's one read and the other room's.
        expect(deadlines.delaysMs).toHaveLength(2);
    });

    it('delivers the signal once a read of its room answers, by a read made after the overdue one ended', async () => {
        const { receiver, silentReads, signal } = await relayWithOverdueRead();

        silentReads[0].resolve(createRtcSignalingRoom());

        await expect.poll(() => silentReads.length, { timeout: HANDED_AGAIN_TIMEOUT_MS }).toBe(2);
        expect(receiver.sent).toEqual([]);
        silentReads[1].resolve(createRtcSignalingRoom());
        await expect.poll(() => receiver.sent).toEqual([signal]);
    });

    it('takes the answer of the overdue read in between two of the signals that wait for it', async () => {
        const { receiver, deadlines, silentReads, timing, send } = await relayBesideSilentRoom();
        const waiting = await Promise.all(Array.from({ length: 12 }, (_, signal) => send(`waiting-${signal}`, SILENT_ROOM)));
        await expect.poll(() => silentReads.length).toBe(1);
        let failedCount = 0;

        deadlines.expire();
        // The store's answer reaches the process as a task of its own.
        setImmediate(() => {
            failedCount = timing.length;
            silentReads[0].resolve(createRtcSignalingRoom());
        });

        await expect.poll(() => silentReads.length, { timeout: HANDED_AGAIN_TIMEOUT_MS }).toBe(2);
        expect(failedCount).toBeLessThanOrEqual(2);
        const answering = setInterval(() => silentReads.forEach((read) => read.resolve(createRtcSignalingRoom())), 1);
        onTestFinished(() => clearInterval(answering));
        await expect.poll(() => receiver.sent.length, { timeout: HANDED_AGAIN_TIMEOUT_MS }).toBe(waiting.length);
    });

    it('starts no read for the copy of an offer whose read is overdue, and delivers each once when the store answers', async () => {
        const { receiver, silentReads, timing, signal, send } = await relayWithOverdueRead();
        const copy = await send('silent', SILENT_ROOM, true);
        await expect.poll(() => timing.length, { timeout: HANDED_AGAIN_TIMEOUT_MS }).toBeGreaterThanOrEqual(4);
        expect(silentReads).toHaveLength(1);

        silentReads[0].resolve(createRtcSignalingRoom());
        await expect.poll(() => silentReads.length, { timeout: HANDED_AGAIN_TIMEOUT_MS }).toBe(2);
        silentReads[1].resolve(createRtcSignalingRoom());

        await expect.poll(() => [...receiver.sent].sort(), { timeout: HANDED_AGAIN_TIMEOUT_MS }).toEqual([signal, copy].sort());
        // The room the second read showed answers for the signal that comes after it (D1278).
        expect(silentReads).toHaveLength(2);
    });

    it('refuses the signal when its recipient has left the room by the time the store answers', async () => {
        const { receiver, bus, silentReads, timing } = await relayWithOverdueRead();

        silentReads[0].resolve(createRtcSignalingRoom());
        await expect.poll(() => silentReads.length, { timeout: HANDED_AGAIN_TIMEOUT_MS }).toBe(2);
        silentReads[1].resolve(createRtcSignalingRoom(['sender']));

        await expect.poll(() => timing.at(-1)).toMatchObject({ operation: 'undelivered', status: 'ok' });
        expect(receiver.sent).toEqual([]);
        expect(bus.published).toEqual([]);
    });

    it('reads the room again once the overdue read has failed, as the end of its connection fails it', async () => {
        const { receiver, silentReads, signal } = await relayWithOverdueRead();

        silentReads[0].reject(new Error('the connection ended'));

        await expect.poll(() => silentReads.length, { timeout: HANDED_AGAIN_TIMEOUT_MS }).toBe(2);
        silentReads[1].resolve(createRtcSignalingRoom());
        await expect.poll(() => receiver.sent).toEqual([signal]);
    });
});
