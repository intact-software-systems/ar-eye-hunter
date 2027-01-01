import type { Page } from '@playwright/test';

import { SOCKET_CLOCK_REPLY_PREFIX } from '../../packages/shared/websocket/socket-clock.ts';

/**
 * What the server sends this page's sockets arrives later by `delayMs`, in order; call it before the page opens. Its
 * clock answers at once, since a page that gets no good answer ends its own connection (D1199).
 */
export async function slowServerMessages(page: Page, delayMs: number): Promise<void> {
    await page.routeWebSocket(/.*/u, (socket) => {
        const server = socket.connectToServer();
        server.onMessage((message) => {
            if (message.toString().startsWith(SOCKET_CLOCK_REPLY_PREFIX)) {
                socket.send(message);
                return;
            }
            setTimeout(() => socket.send(message), delayMs);
        });
    });
}
