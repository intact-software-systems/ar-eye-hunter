import { readBrowserServerExpiryEpochMs } from '@shared-web/browser/connection/server-clock/browser-server-clock-session.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { Either } from '@shared/resilience/Either.ts';
import { computeRtcDeadlineRejection } from '@shared/webrtc/rtc-data-channel-send-queue.ts';
import { describe, expect, it, vi } from 'vitest';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createBrowserMessageSenderFixture, toQueuedMessageAdmission } from './browser-message-sender-fixture.ts';

const EARLIEST_EPOCH_MS = 1_000_000;
const TTL_MS = 1_000;

type SenderFixture = ReturnType<typeof createBrowserMessageSenderFixture>;
type Send = (sender: SenderFixture['sender']) => ReturnType<SenderFixture['sender']['sendRtc' | 'sendWs']>;

const ROOM_SEND = { topicId: 'room.pose', typeId: 'game.pose.v1', payload: { x: 1 }, ttlMs: TTL_MS };
const SENDS: Record<string, Send> = {
    'a room multicast over RTC': (sender) => sender.sendRtc(ROOM_SEND, undefined),
    'a room broadcast over WS': (sender) => sender.sendWs({ ...ROOM_SEND, scope: 'room' }, undefined),
    'a peer message over WS': (sender) => sender.sendWs({ ...ROOM_SEND, scope: 'room', peerId: 'peer-b' }, undefined)
};

/** Everything the carriers are asked to admit from a page whose clock window has the given width. */
async function readAdmittedMessages(
    clockWidthMs: number,
    send: Send
): Promise<{ readonly admitted: readonly ALMessage[]; readonly latestEpochMs: number; }> {
    const middleware = createDefaultApiMiddlewareTestDouble();
    vi.spyOn(middleware.serverTime, 'readWindow').mockReturnValue(
        Either.ofRight({ earliestEpochMs: EARLIEST_EPOCH_MS, latestEpochMs: EARLIEST_EPOCH_MS + clockWidthMs })
    );
    const admitted: ALMessage[] = [];
    const admit = async (message: ALMessage) => {
        admitted.push(message);
        return toQueuedMessageAdmission(message);
    };
    vi.mocked(middleware.middleware.webSocketQueueBox.enqueueOutboxIfAbsent).mockImplementation(admit);
    vi.mocked(middleware.middleware.rtcRxStreamer.enqueueOutboxIfAbsent).mockImplementation(
        async (message) => ({ status: 'queued', ...await admit(message) }) as never
    );
    await send(createBrowserMessageSenderFixture(64 * 1024, undefined, middleware).sender);
    return { admitted, latestEpochMs: readBrowserServerExpiryEpochMs(middleware.serverTime) };
}

describe.each(Object.entries(SENDS))('%s', (_name, send) => {
    it.each([0, 600, 1_000])('is not expired at its own sender with a clock window of %i ms', async (width) => {
        const { admitted, latestEpochMs } = await readAdmittedMessages(width, send);

        expect(admitted).toHaveLength(1);
        const [message] = admitted;
        // The server receives the message as a new fact, so its creation stays at the earliest possible time.
        expect(message!.id.ts).toBe(EARLIEST_EPOCH_MS);
        expect(message!.audit?.createdTs).toBe(EARLIEST_EPOCH_MS);
        // Every judge uses its latest possible time, so the whole lifetime is ahead of the latest possible time here.
        const deadline = message!.constraints!.expiresAtMs!;
        expect(deadline).toBe(EARLIEST_EPOCH_MS + width + TTL_MS);
        expect(computeRtcDeadlineRejection(deadline, latestEpochMs)).toBeUndefined();
        expect(computeRtcDeadlineRejection(deadline, latestEpochMs + TTL_MS)?.status).toBe('expired');
    });
});
