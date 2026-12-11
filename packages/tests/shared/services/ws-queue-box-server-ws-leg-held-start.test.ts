import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    createWsLegChatMessage,
    createWsLegOrigin,
    createWsLegServer,
    readWsLegCarrierPriors,
    readWsLegChatCopies,
    sendWsLegCopy,
    stepWsLegClockTo,
    type WsLegOrigin,
    type WsLegServer
} from './ws-queue-box-server-ws-leg-fixture.ts';

const START_MS = Date.UTC(2026, 11, 11, 12);
/** The lifetime of the origin's first two sends: both end before its third. */
const SHORT_TTL_MS = 2_000;
/** Past the bounded hold's last timer (7 s after the gap at the shortest stretch, which `beforeEach` pins). */
const PAST_HOLD_MS = 11_000;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START_MS);
    // The server draws each track's renewal stretch at random; the shortest keeps the hold's end inside the run.
    vi.spyOn(Math, 'random').mockReturnValue(0);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('the WS server holding a browser origin\'s track at its start, when the origin\'s next copy names no WS send', () => {
    it('keeps admitting the track and delivers the later copies in order once the bounded hold ends', async () => {
        const server = await createWsLegServer();
        const origin = createWsLegOrigin(server, (msgId) => msgId === 'chat-1' ? 'lost' : 'delivered');
        await sendWsLegCopy(origin, createWsLegChatMessage(1, SHORT_TTL_MS));
        await sendWsLegCopy(origin, createWsLegChatMessage(2, SHORT_TTL_MS));
        expect(readWsLegCarrierPriors(server)).toEqual([['chat-2', 1]]);

        // Both lower WS sends end at the origin, so its next copy names none while the server still holds chat-2.
        await advanceTo(server, origin, SHORT_TTL_MS + 500);
        await sendWsLegCopy(origin, createWsLegChatMessage(3, 30_000));
        await sendWsLegCopy(origin, createWsLegChatMessage(4, 30_000));
        expect(readWsLegCarrierPriors(server)).toEqual([['chat-2', 1], ['chat-3', 0], ['chat-4', 3]]);

        await advanceTo(server, origin, PAST_HOLD_MS);

        expect(readWsLegChatCopies(server.peer)).toEqual(['chat-3', 'chat-4']);
    });

    it('delivers the origin\'s next copy after the held copy it follows, a sequence between, once the hold ends', async () => {
        const server = await createWsLegServer();
        const lost = new Set(['chat-1', 'chat-2', 'chat-4']);
        const origin = createWsLegOrigin(server, (msgId) => lost.has(msgId) ? 'lost' : 'delivered');
        await sendWsLegCopy(origin, createWsLegChatMessage(1, SHORT_TTL_MS));
        await sendWsLegCopy(origin, createWsLegChatMessage(2, SHORT_TTL_MS));
        // The server's receipt confirms 3, so the origin stops naming it.
        await sendWsLegCopy(origin, createWsLegChatMessage(3, 30_000, 'receiver'));
        await sendWsLegCopy(origin, createWsLegChatMessage(4, SHORT_TTL_MS));

        await advanceTo(server, origin, SHORT_TTL_MS + 500);
        await sendWsLegCopy(origin, createWsLegChatMessage(5, 30_000));
        expect(readWsLegCarrierPriors(server)).toEqual([['chat-3', 2], ['chat-5', 0]]);

        await advanceTo(server, origin, PAST_HOLD_MS);

        expect(readWsLegChatCopies(server.peer)).toEqual(['chat-3', 'chat-5']);
    });
});

/** Moves the clock to `ms` after the start, walking each side's due work. */
async function advanceTo(server: WsLegServer, origin: WsLegOrigin, ms: number): Promise<void> {
    await stepWsLegClockTo(server, origin, START_MS + ms);
}
