// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useLongReconnect } from '@shared-react/disconnection/use-long-reconnect.ts';
import type { RallarWsStatus } from '@shared-web/browser/rallar-realtime-facade.ts';

import { SwitchableWsStatus, WS_STATUS } from './switchable-ws-status.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean; }).IS_REACT_ACT_ENVIRONMENT = true;

describe('a page whose socket stays closed while it reconnects', () => {
    let ws: SwitchableWsStatus;
    let root: Root;
    let isLongReconnect: boolean | undefined;

    beforeEach(async () => {
        vi.useFakeTimers();
        ws = new SwitchableWsStatus(WS_STATUS.open);
        root = createRoot(document.createElement('div'));
        function Page() {
            isLongReconnect = useLongReconnect(ws);
            return null;
        }
        await act(async () => root.render(createElement(Page)));
    });
    afterEach(async () => {
        await act(async () => root.unmount());
        vi.useRealTimers();
    });

    async function publish(status: RallarWsStatus): Promise<void> {
        await act(async () => ws.publish(status));
    }

    async function pass(ms: number): Promise<void> {
        await act(async () => {
            await vi.advanceTimersByTimeAsync(ms);
        });
    }

    it('says so after 7 s, whatever tries failed meanwhile, until the socket opens again', async () => {
        await publish(WS_STATUS.dropped);
        for (const waitMs of [500, 2_500, 3_000]) {
            await pass(waitMs);
            await publish(WS_STATUS.retrying);
            await publish(WS_STATUS.dropped);
        }
        await pass(999);
        expect(isLongReconnect).toBe(false);
        await pass(1);
        expect(isLongReconnect).toBe(true);

        await publish(WS_STATUS.retrying);
        await pass(10_000);
        expect(isLongReconnect).toBe(true);
        await publish(WS_STATUS.open);
        expect(isLongReconnect).toBe(false);
    });

    it('says nothing in an outage under 7 s, and counts the next one from its own start', async () => {
        await publish(WS_STATUS.dropped);
        await pass(6_999);
        await publish(WS_STATUS.open);
        await pass(60_000);
        expect(isLongReconnect).toBe(false);

        await publish(WS_STATUS.dropped);
        await pass(6_999);
        expect(isLongReconnect).toBe(false);
        await pass(1);
        expect(isLongReconnect).toBe(true);
    });

    it.each(['connecting', 'notConnected', 'closedForGood'] as const)('says nothing while the page does not reconnect: %s', async (state) => {
        await publish(WS_STATUS[state]);
        await pass(60_000);

        expect(isLongReconnect).toBe(false);
    });

    it('says nothing in a short outage after a long one', async () => {
        await publish(WS_STATUS.dropped);
        await pass(20_000);
        await publish(WS_STATUS.open);

        await publish(WS_STATUS.dropped);
        expect(isLongReconnect).toBe(false);
        await pass(6_999);
        expect(isLongReconnect).toBe(false);
        await publish(WS_STATUS.open);
        expect(isLongReconnect).toBe(false);
    });

    it('stops saying so when the connection ends', async () => {
        await publish(WS_STATUS.dropped);
        await pass(7_000);
        expect(isLongReconnect).toBe(true);

        await publish(WS_STATUS.notConnected);
        expect(isLongReconnect).toBe(false);
    });

    it('hears nothing more once its page is gone', async () => {
        await publish(WS_STATUS.dropped);
        await act(async () => root.unmount());

        expect(ws.listenerCount).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });
});
