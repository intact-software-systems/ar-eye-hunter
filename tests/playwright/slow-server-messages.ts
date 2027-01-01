import type { Page } from '@playwright/test';

/** Everything the server sends this page's sockets arrives later by `delayMs`, in order; call it before the page opens. */
export async function slowServerMessages(page: Page, delayMs: number): Promise<void> {
    await page.routeWebSocket(/.*/u, (socket) => {
        const server = socket.connectToServer();
        server.onMessage((message) => {
            setTimeout(() => socket.send(message), delayMs);
        });
    });
}
