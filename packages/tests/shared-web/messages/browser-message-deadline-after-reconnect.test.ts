import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarFacade } from '@shared-web/browser/rallar-facade-contract.ts';
import { AL_RECEIPT_DEADLINE_GRACE_MS } from '@shared/al-contracts/al-control.ts';
import type { ALDurabilityAlgo } from '@shared/al-contracts/al-policy.ts';
import type { ALDeliveryState } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundRuntimeDiagnosticsEvent } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createDefaultBrowserServerClockFixture } from '../connection/browser-server-clock-fixture.ts';
import {
    createRallarTestFacade,
    getRallarFacadeMocks,
    resetRallarFacadeTestRuntime
} from './rallar-facade-test-runtime.ts';
// After the facade runtime: its mocks must be registered before the fixture loads the modules they replace.
import { createRoomCommand, toCompleteReceipt } from './browser-message-resumed-hand-over-fixture.ts';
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
    it('reads expired once the current connection\'s clock has passed the deadline and the receipt grace, and not before', async () => {
        const serverTime = createDefaultBrowserServerClockFixture();
        const context = createDefaultApiMiddlewareTestDouble({ serverTime });
        vi.mocked(context.middleware.webSocketQueueBox.enqueueOutboxIfAbsent)
            .mockImplementation(async (message) => toQueuedMessageAdmission(message));
        const fixture = createBrowserMessageSenderFixture(64 * 1024, undefined, context);
        const handle = await fixture.sender.sendWs(COMMAND, undefined);
        await serverTime.close();
        fixture.replaceTransport();

        await vi.advanceTimersByTimeAsync(TTL_MS + AL_RECEIPT_DEADLINE_GRACE_MS - 1);
        expect(handle.lifecycle().state).toBe('queued');
        await vi.advanceTimersByTimeAsync(1);

        expect(handle.lifecycle().state).toBe('expired');
    });
});

describe('a command whose receipt no later connection can bring, once its connection ended', () => {
    it('reads expired from the deadline on, and its listener hears that from the read', async () => {
        const page = await sendCommandThenLoseConnection('volatile');
        const heard: ALDeliveryState[] = [];
        page.handle.onEvent(({ state }) => {
            heard.push(state);
        });

        await vi.advanceTimersByTimeAsync(5_000);
        await page.facade.connect();
        await vi.advanceTimersByTimeAsync(TTL_MS - 5_000);

        expect(heard).toEqual([]);
        expect(page.handle.lifecycle().state).toBe('expired');
        expect(heard).toEqual(['expired']);
    });

    it('ends a wait opened while the page was away at the deadline, once the page is back', async () => {
        const page = await sendCommandThenLoseConnection('volatile');
        const settled = vi.fn();
        void page.handle.wait().then(({ lifecycle }) => settled(lifecycle.state));

        await vi.advanceTimersByTimeAsync(5_000);
        await page.facade.connect();
        await vi.advanceTimersByTimeAsync(TTL_MS - 5_001);
        expect(settled).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);

        expect(settled).toHaveBeenCalledExactlyOnceWith('expired');
    });

    it.each([
        { by: 'its own timer', back: 'before', reconnectAtMs: 5_000 },
        { by: 'the reconnect', back: 'after', reconnectAtMs: 45_000 }
    ])('ends a wait opened before the end by $by when the page is back $back the deadline', async ({ reconnectAtMs }) => {
        const facade = createRallarTestFacade();
        const handle = await sendCommand(facade, 'volatile');
        const settled = vi.fn();
        void handle.wait().then(({ lifecycle }) => settled(lifecycle.state));
        await loseConnection();

        await vi.advanceTimersByTimeAsync(reconnectAtMs);
        await facade.connect();
        await vi.advanceTimersByTimeAsync(TTL_MS);

        expect(settled).toHaveBeenCalledExactlyOnceWith('expired');
    });
});

describe('a command with a durable receipt row, once its connection ended', () => {
    it.each(['local-outbox', 'local-checkpoint'] as const)(
        'reads acknowledged when the page is back after the deadline and its receipt follows (%s)',
        async (durability) => {
            const facade = createRallarTestFacade();
            const handle = await sendCommand(facade, durability);
            const settled = vi.fn();
            void handle.wait().then(({ lifecycle }) => settled(lifecycle.state));
            await loseConnection();

            await vi.advanceTimersByTimeAsync(45_000);
            await facade.connect();
            await vi.advanceTimersByTimeAsync(200);
            settleCompleteReceipt(handle);
            await vi.advanceTimersByTimeAsync(0);

            expect(settled).toHaveBeenCalledExactlyOnceWith('acknowledged');
            expect(handle.lifecycle().lateSettlementCount).toBe(0);
        }
    );

    it('reads acknowledged when its receipt comes 0.5 s before the deadline and the new clock may run 875 ms ahead', async () => {
        const page = await sendCommandThenLoseConnection('local-outbox');
        await vi.advanceTimersByTimeAsync(5_000);
        mocks.readServerEpochMs = () => Date.now() + 875;
        await page.facade.connect();
        await vi.advanceTimersByTimeAsync(TTL_MS - 5_500);
        expect(page.handle.lifecycle().state).toBe('transport-accepted');

        settleCompleteReceipt(page.handle);

        expect(page.handle.lifecycle().state).toBe('acknowledged');
    });

    it.each([
        { back: 'before the deadline', reconnectAtMs: 5_000 },
        { back: 'after the deadline', reconnectAtMs: 45_000 }
    ])('ends its wait expired once the receipt grace has passed too when the page is back $back', async ({ reconnectAtMs }) => {
        const page = await sendCommandThenLoseConnection('local-outbox');
        const settled = vi.fn();
        void page.handle.wait().then(({ lifecycle }) => settled(lifecycle.state));

        await vi.advanceTimersByTimeAsync(reconnectAtMs);
        await page.facade.connect();
        await vi.advanceTimersByTimeAsync(TTL_MS + AL_RECEIPT_DEADLINE_GRACE_MS - reconnectAtMs - 1);
        expect(settled).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);

        expect(settled).toHaveBeenCalledExactlyOnceWith('expired');
    });

    it('reads expired at the deadline while the connection it left on lives', async () => {
        const handle = await sendCommand(createRallarTestFacade(), 'local-outbox');

        await vi.advanceTimersByTimeAsync(TTL_MS);

        expect(handle.lifecycle().state).toBe('expired');
    });

    it('stays undecided while the page has no connection to read the server\'s time from', async () => {
        const page = await sendCommandThenLoseConnection('local-outbox');

        await vi.advanceTimersByTimeAsync(185_000);

        expect(page.handle.lifecycle().state).toBe('transport-accepted');
    });
});

describe('an RTC send a reload resumed, once the connection that resumed it ended', () => {
    it('states its outcome expired at the time of the page\'s current connection', async () => {
        const diagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
        const resumed = createRoomCommand();
        mocks.apiMiddleware = createDefaultApiMiddlewareTestDouble({
            session: { expiresAtEpochMs: Date.now() + 3_600_000 },
            middleware: {
                outboundDiagnostics: (event) => diagnostics.push(event),
                rtcRxStreamer: { watchResumedFallbacks: async (watch) => watch([resumed]) }
            }
        });
        const facade = createRallarTestFacade();
        await facade.connect();
        await vi.advanceTimersByTimeAsync(2_000);
        await loseConnection();
        await vi.advanceTimersByTimeAsync(3_000);
        await facade.connect();

        await vi.advanceTimersByTimeAsync(TTL_MS + AL_RECEIPT_DEADLINE_GRACE_MS - 5_000);

        expect(diagnostics.filter(({ kind }) => kind === 'resumed-send-outcome')).toEqual([
            expect.objectContaining({ msgId: resumed.id.msgId, state: 'expired', atMs: Date.now() })
        ]);
    });
});

async function sendCommandThenLoseConnection(durability: ALDurabilityAlgo) {
    const facade = createRallarTestFacade();
    const handle = await sendCommand(facade, durability);
    await loseConnection();
    return { facade, handle };
}

/** Admitted as the browser's lanes state it: `durable` exactly where the receipt row outlives the page's memory. */
async function sendCommand(facade: RallarFacade, durability: ALDurabilityAlgo): Promise<RallarMessageHandle> {
    vi.mocked(mocks.apiMiddleware.middleware.webSocketQueueBox.enqueueOutboxIfAbsent)
        .mockImplementation(async (message) => ({
            ...toQueuedMessageAdmission(message),
            verdict: { kind: 'admitted', durable: durability !== 'volatile', queuedAttempts: 1 }
        }));
    await facade.connect();
    const handle = await facade.messages.ws.send({ ...COMMAND, qos: { durability: { algo: durability } } });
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

function settleCompleteReceipt(handle: RallarMessageHandle): void {
    mocks.deliverySettlements!.ws({ ...toCompleteReceipt(handle.msgId, 'ws'), traceId: handle.traceId });
}

async function loseConnection(): Promise<void> {
    await mocks.serverClock!.close(new Error('No good clock answer over the open socket in time.'));
}
