import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    createWsLegChatMessage,
    createWsLegOrigin,
    createWsLegServer,
    readWsLegCarrierPriors,
    readWsLegChatCopies,
    sendWsLegCopy,
    stepWsLegClockTo,
    WS_LEG_NOT_READY_RETRY_MS
} from './ws-queue-box-server-ws-leg-fixture.ts';

const START_MS = Date.UTC(2026, 11, 11, 12);
/** The lifetime of the origin's send that never reaches the server: it ends before the copies above it are sent. */
const VANISHING_TTL_MS = 1_000;
/** The lifetime of the held copy that expires at the server while it waits. */
const EXPIRING_TTL_MS = 5_000;
/** The lifetime of every other send: past the socket's retry of the awaited one. */
const LONG_TTL_MS = 120_000;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START_MS);
});

afterEach(() => {
    vi.useRealTimers();
});

describe('the WS server holding two copies of a browser origin\'s track for one WS send, one of which expires', () => {
    it('delivers the awaited send and the live copy behind it, passing the expired one, and keeps admitting the track', async () => {
        const server = await createWsLegServer();
        const origin = createWsLegOrigin(server, (msgId) => {
            if (msgId === 'chat-3') {
                return 'lost';
            }
            // The socket refuses 2 at first and takes it at the pair's retry, after 4 expired at the server.
            return msgId === 'chat-2' && Date.now() < START_MS + WS_LEG_NOT_READY_RETRY_MS ? 'not-ready' : 'delivered';
        });
        // The server's receipts confirm 1 and 4, so the origin stops naming them.
        await sendWsLegCopy(origin, createWsLegChatMessage(1, LONG_TTL_MS, 'receiver'));
        await sendWsLegCopy(origin, createWsLegChatMessage(2, LONG_TTL_MS));
        await sendWsLegCopy(origin, createWsLegChatMessage(3, VANISHING_TTL_MS));
        await stepWsLegClockTo(server, origin, START_MS + VANISHING_TTL_MS + 500);
        await sendWsLegCopy(origin, createWsLegChatMessage(4, EXPIRING_TTL_MS, 'receiver'));
        await stepWsLegClockTo(server, origin, START_MS + VANISHING_TTL_MS + 750);
        await sendWsLegCopy(origin, createWsLegChatMessage(5, LONG_TTL_MS));
        expect(readWsLegCarrierPriors(server)).toEqual([['chat-1', 0], ['chat-4', 2], ['chat-5', 2]]);

        await stepWsLegClockTo(server, origin, START_MS + WS_LEG_NOT_READY_RETRY_MS + 1_000);
        await sendWsLegCopy(origin, createWsLegChatMessage(6, LONG_TTL_MS));
        await stepWsLegClockTo(server, origin, START_MS + WS_LEG_NOT_READY_RETRY_MS + 2_000);

        expect(readWsLegCarrierPriors(server).map(([msgId]) => msgId)).toEqual(['chat-1', 'chat-4', 'chat-5', 'chat-2', 'chat-6']);
        expect(readWsLegChatCopies(server.peer)).toEqual(['chat-1', 'chat-2', 'chat-5', 'chat-6']);
    }, 30_000);
});

describe('the WS server holding a copy mid-track for a lower WS send that ended at the origin', () => {
    it('delivers the origin\'s next copies at once when they name no WS send, and lets the held copy go', async () => {
        const server = await createWsLegServer();
        const origin = createWsLegOrigin(server, (msgId) => msgId === 'chat-2' ? 'lost' : 'delivered');
        await sendWsLegCopy(origin, createWsLegChatMessage(1, LONG_TTL_MS, 'receiver'));
        await sendWsLegCopy(origin, createWsLegChatMessage(2, VANISHING_TTL_MS));
        // The server's receipt confirms 3, and 2 ends at the origin, so the origin's next copy names no WS send.
        await sendWsLegCopy(origin, createWsLegChatMessage(3, LONG_TTL_MS, 'receiver'));
        await stepWsLegClockTo(server, origin, START_MS + VANISHING_TTL_MS + 1_000);
        await sendWsLegCopy(origin, createWsLegChatMessage(4, LONG_TTL_MS));
        await stepWsLegClockTo(server, origin, START_MS + VANISHING_TTL_MS + 2_000);
        await sendWsLegCopy(origin, createWsLegChatMessage(5, LONG_TTL_MS));
        await stepWsLegClockTo(server, origin, START_MS + VANISHING_TTL_MS + 3_000);

        expect(readWsLegCarrierPriors(server)).toEqual([['chat-1', 0], ['chat-3', 2], ['chat-4', 0], ['chat-5', 4]]);
        // 3 can never follow 2 in order; holding 4 and 5 behind it would hold every later copy until 3 expired.
        expect(readWsLegChatCopies(server.peer)).toEqual(['chat-1', 'chat-4', 'chat-5']);
    }, 30_000);
});
