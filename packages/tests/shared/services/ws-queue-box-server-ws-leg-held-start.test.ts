import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';

import { drainOutboundWorkDueNow } from '../alm/outbound-runtime-test-fixture.ts';
import type { SimulatedWebSocket } from '../native-websocket-fixture.ts';
import { settleQueueEngine } from './ws-queue-box-server-receipt-fixture.ts';
import {
    createWsLegOrigin,
    createWsLegServer,
    WS_LEG_ORIGIN,
    WS_LEG_ROOM,
    type WsLegOrigin,
    type WsLegServer
} from './ws-queue-box-server-ws-leg-fixture.ts';

const START_MS = Date.UTC(2026, 11, 11, 12);
/** The lifetime of the origin's first two sends: both end before its third. */
const SHORT_TTL_MS = 2_000;
/** Past the bounded hold's last timer (7 s after the gap at the shortest stretch, which `beforeEach` pins). */
const PAST_HOLD_MS = 11_000;
/** How far one step of the clock moves, well inside the shortest renewal interval (1 s). */
const STEP_MS = 250;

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
        await send(origin, createChatMessage(1, SHORT_TTL_MS));
        await send(origin, createChatMessage(2, SHORT_TTL_MS));
        expect(readCarrierPriors(server)).toEqual([['chat-2', 1]]);

        // Both lower WS sends end at the origin, so its next copy names none while the server still holds chat-2.
        await advanceTo(server, origin, SHORT_TTL_MS + 500);
        await send(origin, createChatMessage(3, 30_000));
        await send(origin, createChatMessage(4, 30_000));
        expect(readCarrierPriors(server)).toEqual([['chat-2', 1], ['chat-3', 0], ['chat-4', 3]]);

        await advanceTo(server, origin, PAST_HOLD_MS);

        expect(readChatCopies(server.peer)).toEqual(['chat-3', 'chat-4']);
    });
});

async function send(origin: WsLegOrigin, message: ALMessage): Promise<void> {
    const admitted = await origin.runtime.enqueueIfAbsent(message);
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    await drainOutboundWorkDueNow(origin.runtime, origin.stores.ws);
}

/**
 * Moves the clock to `ms` after the start a step at a time, running what each side has due at every step: each gap
 * timer of the server arms the next one when it runs, so the schedule is walked, not jumped.
 */
async function advanceTo(server: WsLegServer, origin: WsLegOrigin, ms: number): Promise<void> {
    for (let at = Math.min(Date.now() - START_MS + STEP_MS, ms);; at = Math.min(at + STEP_MS, ms)) {
        vi.setSystemTime(START_MS + at);
        await drainOutboundWorkDueNow(origin.runtime, origin.stores.ws);
        await settleQueueEngine(server.instance.engine);
        if (at === ms) {
            return;
        }
    }
}

/** Each copy the server admitted, with the lower WS send it named. */
function readCarrierPriors(server: WsLegServer): readonly (readonly [string, number | undefined])[] {
    return server.accepted.map((copy) => [copy.id.msgId, copy.ordering?.carrierPriorSeq] as const);
}

/** The chat sends the member's socket received, in the order it received them. */
function readChatCopies(socket: SimulatedWebSocket): readonly string[] {
    return socket.sent.map((frame) => decodePersistedALMessage(frame).id.msgId).filter((msgId) => msgId.startsWith('chat-'));
}

/** An ordered, unreceipted chat send of the origin in the room, with its own lifetime. */
function createChatMessage(seq: number, ttlMs: number): ALMessage {
    const message = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: WS_LEG_ORIGIN,
        route: newALRoute('room.chat', WS_LEG_ROOM.groupId, 'chat'),
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { seq },
        options: { groupRef: WS_LEG_ROOM, ttlMs, ack: 'none', reliability: 'at-least-once', ordering: { orderingKey: 'chat' } }
    });
    return { ...message, id: { ...message.id, msgId: `chat-${seq}` } };
}
