import type { RallarFacade } from '@shared-web/browser/rallar-facade-contract.ts';
import type { ALDeliveryState } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createDefaultBrowserServerClockFixture } from '../connection/browser-server-clock-fixture.ts';
import {
    createRallarTestFacade,
    getRallarFacadeMocks,
    resetRallarFacadeTestRuntime
} from './rallar-facade-test-runtime.ts';
// After the facade runtime: its mocks must be registered before the fixture loads the modules they replace.
import { createBrowserMessageSenderFixture, toQueuedMessageAdmission } from './browser-message-sender-fixture.ts';

const TTL_MS = 30_000;
const COMMAND = {
    typeId: 'app.order.v1',
    payload: { order: 1 },
    scope: 'room',
    roomRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
    ack: 'receiver',
    reliability: 'at-least-once',
    ttlMs: TTL_MS
} as const;

const mocks = getRallarFacadeMocks();

beforeEach(() => {
    vi.useFakeTimers();
    resetRallarFacadeTestRuntime();
    // A sign-in that outlives every test here: its end would release the handles.
    mocks.apiMiddleware = createDefaultApiMiddlewareTestDouble({ session: { expiresAtEpochMs: Date.now() + 3_600_000 } });
});
afterEach(() => {
    vi.useRealTimers();
});

describe('a receipted send whose transport was replaced before its receipt', () => {
    it('reads expired once the current connection\'s clock has reached the deadline, and not before', async () => {
        const serverTime = createDefaultBrowserServerClockFixture();
        const context = createDefaultApiMiddlewareTestDouble({ serverTime });
        vi.mocked(context.middleware.webSocketQueueBox.enqueueOutboxIfAbsent)
            .mockImplementation(async (message) => toQueuedMessageAdmission(message));
        const fixture = createBrowserMessageSenderFixture(64 * 1024, undefined, context);
        const handle = await fixture.sender.sendWs(COMMAND, undefined);
        await serverTime.close();
        fixture.replaceTransport();

        await vi.advanceTimersByTimeAsync(TTL_MS - 1);
        expect(handle.lifecycle().state).toBe('queued');
        await vi.advanceTimersByTimeAsync(1);

        expect(handle.lifecycle().state).toBe('expired');
    });
});

describe('a page\'s command whose connection ended before its receipt', () => {
    it.each([
        { reconnect: 'before', reconnectAtMs: 5_000 },
        { reconnect: 'after', reconnectAtMs: 45_000 }
    ])('reads expired, to its listener too, when the page is back $reconnect the deadline', async ({ reconnectAtMs }) => {
        const page = await sendCommandThenLoseConnection();
        const heard: ALDeliveryState[] = [];
        page.handle.onEvent(({ state }) => {
            heard.push(state);
        });

        await vi.advanceTimersByTimeAsync(reconnectAtMs);
        await page.facade.connect();
        await vi.advanceTimersByTimeAsync(185_000 - reconnectAtMs);

        expect(page.handle.lifecycle().state).toBe('expired');
        expect(heard).toEqual(['expired']);
    });

    it.each([
        { reconnect: 'before', reconnectAtMs: 5_000 },
        { reconnect: 'after', reconnectAtMs: 45_000 }
    ])('ends a wait opened before the end when the page is back $reconnect the deadline', async ({ reconnectAtMs }) => {
        const facade = createRallarTestFacade();
        const handle = await sendCommand(facade);
        const settled = vi.fn();
        void handle.wait().then(({ lifecycle }) => settled(lifecycle.state));
        await loseConnection();

        await vi.advanceTimersByTimeAsync(reconnectAtMs);
        await facade.connect();
        await vi.advanceTimersByTimeAsync(185_000 - reconnectAtMs);

        expect(settled).toHaveBeenCalledExactlyOnceWith('expired');
    });

    it('ends a wait opened while the page was away once the page is back', async () => {
        const page = await sendCommandThenLoseConnection();
        const settled = vi.fn();
        void page.handle.wait().then(({ lifecycle }) => settled(lifecycle.state));

        await vi.advanceTimersByTimeAsync(5_000);
        await page.facade.connect();
        await vi.advanceTimersByTimeAsync(TTL_MS - 5_001);
        expect(settled).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);

        expect(settled).toHaveBeenCalledExactlyOnceWith('expired');
    });

    it('still reads acknowledged when its receipt arrives on the later connection before the deadline', async () => {
        const page = await sendCommandThenLoseConnection();
        await vi.advanceTimersByTimeAsync(5_000);
        await page.facade.connect();
        await vi.advanceTimersByTimeAsync(TTL_MS - 5_001);
        expect(page.handle.lifecycle().state).toBe('transport-accepted');

        mocks.deliverySettlements!.ws({
            kind: 'acknowledgement',
            msgId: page.handle.msgId,
            traceId: page.handle.traceId,
            carrier: 'ws',
            atMs: Date.now(),
            mode: 'receiver',
            confirmedHopPeerIds: [],
            unconfirmedHopPeerIds: [],
            expectedRecipientPeerIds: ['peer-b'],
            confirmedRecipientPeerIds: ['peer-b'],
            unconfirmedRecipientPeerIds: [],
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            complete: true
        });
        await vi.advanceTimersByTimeAsync(TTL_MS);

        expect(page.handle.lifecycle().state).toBe('acknowledged');
    });

    it('stays undecided while the page has no connection to read the server\'s time from', async () => {
        const page = await sendCommandThenLoseConnection();

        await vi.advanceTimersByTimeAsync(185_000);

        expect(page.handle.lifecycle().state).toBe('transport-accepted');
    });
});

async function sendCommandThenLoseConnection() {
    const facade = createRallarTestFacade();
    const handle = await sendCommand(facade);
    await loseConnection();
    return { facade, handle };
}

async function sendCommand(facade: RallarFacade) {
    vi.mocked(mocks.apiMiddleware.middleware.webSocketQueueBox.enqueueOutboxIfAbsent)
        .mockImplementation(async (message) => toQueuedMessageAdmission(message));
    await facade.connect();
    const handle = await facade.messages.ws.send(COMMAND);
    await vi.advanceTimersByTimeAsync(0);
    mocks.deliverySettlements!.ws({
        kind: 'attempt-settled',
        msgId: handle.msgId,
        traceId: handle.traceId,
        carrier: 'ws',
        atMs: Date.now(),
        attemptId: 'attempt-1',
        outcome: 'sent',
        submissionAttempted: true,
        detail: undefined,
        willRetry: false
    });
    expect(handle.lifecycle().state).toBe('transport-accepted');
    return handle;
}

async function loseConnection(): Promise<void> {
    await mocks.serverClock!.close(new Error('No good clock answer over the open socket in time.'));
}
